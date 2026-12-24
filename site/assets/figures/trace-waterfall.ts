/**
 * <gr-trace-waterfall> — one checkout request drawn as a waterfall of spans
 * across six services, plus fifty traces put through a sampler. Toggle the
 * critical path, drop the trace header on one hop to orphan a subtree, and
 * switch between keeping every trace, head sampling, and tail sampling.
 *
 * Position carries the meaning (start and length of each bar, height of each
 * trace); fill, outline, and the typed marker column repeat it in text and
 * shape, and the readout states each change in a sentence.
 * Authoring contract for interactive figures: docs/figures.md.
 */
const SCALE = 440;
const SPANS = [
  { id: 1, svc: "gateway", op: "POST /checkout", s: 0, e: 420, parent: 0 },
  { id: 2, svc: "checkout", op: "PlaceOrder", s: 10, e: 410, parent: 1 },
  { id: 3, svc: "cart", op: "GetCart", s: 16, e: 58, parent: 2 },
  { id: 4, svc: "pricing", op: "Quote", s: 64, e: 170, parent: 2 },
  { id: 5, svc: "pricing", op: "load rules", s: 72, e: 160, parent: 4 },
  { id: 6, svc: "inventory", op: "Reserve", s: 64, e: 118, parent: 2 },
  { id: 7, svc: "payment", op: "Charge", s: 196, e: 398, parent: 2 },
  { id: 8, svc: "payment", op: "bank authorize", s: 204, e: 386, parent: 7 },
];
const ORPHANED = new Set([7, 8]);
const SLOW = new Set([9, 27, 38]);
const ERROR = 14;
const SLOW_MS = 1000;

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

const SLOW_TIMES = [1850, 2400, 3100];
const TRACES = Array.from({ length: 50 }, (_, i) => ({
  id: hash(`trace-${i}`),
  ms: SLOW.has(i)
    ? SLOW_TIMES[[...SLOW].indexOf(i)]
    : 180 + (hash(`dur-${i}`) % 100) * 3.4,
  error: i === ERROR,
}));
type Span = (typeof SPANS)[number];
type Trace = (typeof TRACES)[number];

const KEEP = {
  all: () => true,
  head: t => t.id < 0.1 * 2 ** 32,
  tail: t => t.error || t.ms > SLOW_MS,
} satisfies Record<string, (trace: Trace) => boolean>;

type Mode = keyof typeof KEEP;

const depth = (span: Span): number =>
  span.parent ? 1 + depth(SPANS.find(p => p.id === span.parent)!) : 0;
const pct = (ms: number) => `${((ms / SCALE) * 100).toFixed(2)}%`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  .row { display: grid; grid-template-columns: 3ch 13rem minmax(0, 1fr); gap: 0.5rem; align-items: center; height: 2.6em; }
  .mark { color: var(--text); font-weight: 600; }
  .name { overflow: hidden; white-space: nowrap; line-height: 1.25; }
  .name b { display: block; color: var(--text); font-weight: 500; }
  .track { position: relative; height: 1rem; border-left: 1px solid var(--chart-grid); }
  .bar, .gap { position: absolute; top: 0; bottom: 0; box-sizing: border-box; }
  .bar { background: var(--series-1); border: 1px solid var(--series-1); }
  .bar.off { background: none; border-color: var(--border-strong); }
  .bar.orphan { background: none; border: 1px dashed var(--critical); }
  .gap { background: var(--surface); border: 1px dashed var(--attention); visibility: hidden; }
  .axis .track { border: 0; height: 1.5em; }
  .tick { position: absolute; top: 0; transform: translateX(-50%); color: var(--muted); }
  .tick:first-child { transform: none; }
  .sampling { margin-top: 1.2rem; padding-top: 1rem; border-top: 1px solid var(--border); }
  .count { margin: 0 0 0.5rem; color: var(--text); }
  svg { display: block; width: 100%; height: auto; shape-rendering: crispEdges; }
  .kept { fill: var(--accent); stroke: var(--accent); }
  .dropped { fill: none; stroke: var(--border-strong); }
  .err { fill: var(--critical); }
  .limit { stroke: var(--muted); stroke-dasharray: 4 3; }
  @media (max-width: 34rem) { .row { grid-template-columns: 3ch 9rem minmax(0, 1fr); gap: 0.35rem; } .readout { min-height: 9em; } .minor { display: none; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label><input type="checkbox" data-key="path"> critical path</label>
    <label><input type="checkbox" data-key="broken"> drop the header on checkout → payment</label>
    <label>sampling <select aria-label="Sampling policy for the 50 traces">
      <option value="all">keep all</option>
      <option value="head">head 10%</option>
      <option value="tail">tail: slow + errors</option>
    </select></label>
  </div>
  <p class="readout" role="status"></p>
  <div class="waterfall" role="img" aria-label="Waterfall of the eight spans in one checkout trace">
    <div class="row axis"><span></span><span>service / operation</span><div class="track">${[0, 100, 200, 300, 400].map(ms => `<span class="tick${ms % 200 ? " minor" : ""}" style="left: ${pct(ms)}">${ms}${ms ? "" : " ms"}</span>`).join("")}</div></div>
    ${SPANS.map(span => `<div class="row"><span class="mark"></span><span class="name" style="padding-left: ${depth(span) * 0.5}rem"><b>${span.svc} · ${span.e - span.s} ms</b>${span.op}</span><div class="track"><div class="bar" style="left: ${pct(span.s)}; width: ${pct(span.e - span.s)}"></div><div class="gap"></div></div></div>`).join("")}
  </div>
  <div class="sampling">
    <p class="count"></p>
    <svg viewBox="0 0 500 100" role="img" aria-label="Fifty checkout traces as bars, height by duration"></svg>
  </div>`;

function criticalPath(spans: Span[]) {
  const on = new Set([spans[0].id]);
  const gaps = new Map<number, [from: number, to: number]>();
  const walk = (span: Span) => {
    const kids = spans.filter(k => k.parent === span.id);
    let end = span.e;
    for (;;) {
      const next = kids
        .filter(k => k.e <= end && !on.has(k.id))
        .toSorted((a, b) => b.e - a.e)[0];
      if (!next) break;
      if (end - next.e >= 20 && !gaps.has(span.id)) {
        gaps.set(span.id, [next.e, end]);
      }
      on.add(next.id);
      walk(next);
      end = next.s;
    }
  };
  walk(spans[0]);
  return { on, gaps };
}

class TraceWaterfall extends HTMLElement {
  declare rows: HTMLElement[];
  declare parts: {
    readout: HTMLElement;
    count: HTMLElement;
    svg: SVGSVGElement;
    select: HTMLSelectElement;
  };
  declare state: { path: boolean; broken: boolean; mode: Mode };
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.rows = [
      ...root.querySelectorAll<HTMLElement>(".waterfall .row:not(.axis)"),
    ];
    this.parts = {
      readout: root.querySelector<HTMLElement>(".readout")!,
      count: root.querySelector<HTMLElement>(".count")!,
      svg: root.querySelector("svg")!,
      select: root.querySelector("select")!,
    };
    this.state = { path: false, broken: false, mode: "all" };
    this.message =
      "One checkout request: 8 spans from 6 services in one trace, 420 ms end to end. Turn on the critical path to see which spans set that time.";
    this.render();

    root.addEventListener("change", event => {
      const key = (event.target as HTMLElement).dataset.key as
        | "path"
        | "broken"
        | undefined;
      if (key) this.state[key] = (event.target as HTMLInputElement).checked;
      else this.state.mode = (event.target as HTMLSelectElement).value as Mode;
      this.message = this.describe(key ?? "mode");
      this.render();
    });
  }

  describe(key: keyof TraceWaterfall["state"]) {
    const { path, broken, mode } = this.state;
    if (key === "mode") {
      const kept = TRACES.filter(KEEP[mode]);
      const slow = kept.filter(t => t.ms > SLOW_MS).length;
      if (mode === "head") {
        return `Head sampling decided at the root, by trace ID, before anything was slow: it kept ${kept.length} of 50 and ${slow} of the 3 slow traces. Missing all 3 happens 0.9³ ≈ 73% of the time.`;
      }
      if (mode === "tail") {
        return `Tail sampling waited for each trace to finish, then kept ${kept.length} of 50: all ${slow} slow traces and the 1 error. The price is buffering every span until the decision.`;
      }
      return "Keeping every trace: all 50, including the 3 slow ones (over 1 s) and the 1 that ended in an error.";
    }
    if (key === "broken" && broken) {
      return "Checkout called payment without a traceparent header. Payment's 2 spans began a new trace with no parent (an orphan), and this trace shows 240 ms of checkout with nothing under it.";
    }
    if (key === "broken") {
      return "The header is back: payment's spans rejoin the trace as children of checkout.";
    }
    if (!path) return "Critical path hidden. Every span is drawn the same.";
    return broken
      ? "The critical path now ends in a 240 ms hole in checkout: the trace cannot say the time went to payment."
      : "Critical path: gateway, checkout, cart, pricing, payment, bank. Inventory runs beside pricing and finishes first, so making it faster saves nothing. The dashed hole is 26 ms in checkout with no child span.";
  }

  render() {
    const { path, broken, mode } = this.state;
    const inTrace = SPANS.filter(s => !(broken && ORPHANED.has(s.id)));
    const { on, gaps } = criticalPath(inTrace);
    SPANS.forEach((span, i) => {
      const row = this.rows[i];
      const orphan = broken && ORPHANED.has(span.id);
      const bar = row.querySelector(".bar")!;
      bar.classList.toggle("orphan", orphan);
      bar.classList.toggle("off", path && !orphan && !on.has(span.id));
      row.querySelector(".mark")!.textContent = orphan
        ? "OR"
        : path && on.has(span.id)
          ? "CP"
          : "";
      const gap = row.querySelector<HTMLElement>(".gap")!;
      const range = path ? gaps.get(span.id) : null;
      gap.style.visibility = range ? "visible" : "hidden";
      if (range) {
        gap.style.left = pct(range[0]);
        gap.style.width = pct(range[1] - range[0]);
      }
    });

    const kept = TRACES.filter(KEEP[mode]);
    const slow = kept.filter(t => t.ms > SLOW_MS).length;
    this.parts.count.textContent = `50 checkout traces by duration · kept ${kept.length} of 50 · slow kept ${slow} of 3`;
    const y = (ms: number) => Math.round(96 - (ms / 3200) * 84);
    this.parts.svg.innerHTML =
      `<line class="limit" x1="0" x2="500" y1="${y(SLOW_MS)}" y2="${y(SLOW_MS)}"/>` +
      TRACES.map((t, i) => {
        const cls = KEEP[mode](t) ? "kept" : "dropped";
        const top = y(t.ms);
        const err = t.error
          ? `<rect class="err" x="${i * 10 + 2}" y="${top - 9}" width="6" height="6"/>`
          : "";
        return `<rect class="${cls}" x="${i * 10 + 1.5}" y="${top}" width="7" height="${96 - top}"/>${err}`;
      }).join("");
    this.parts.readout.textContent = this.message;
  }
}

customElements.define("gr-trace-waterfall", TraceWaterfall);
