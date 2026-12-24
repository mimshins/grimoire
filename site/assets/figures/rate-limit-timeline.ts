/**
 * <gr-rate-limit-timeline> — one fixed stream of 40 requests over ten seconds,
 * with a burst around the five-second mark, run through a chosen rate-limiting
 * algorithm. Each request is drawn in a quarter-second column, above the axis
 * when let through and below it when rejected; a band underneath traces the
 * limiter's state, and a bracket marks the busiest one-second span.
 * Authoring contract: docs/figures.md. The stream is fixed and every part has a
 * reserved size, so the figure is deterministic and never shifts.
 */
const BURSTS = [7600, 7650, 7700, 7800];
const TIMES = [
  ...Array.from({ length: 20 }, (_, k) => 250 + 500 * k),
  ...Array.from({ length: 16 }, (_, i) => 4520 + 60 * i),
  ...BURSTS,
].toSorted((a, b) => a - b);
const ALGS = {
  token: "Token bucket",
  fixed: "Fixed window",
  log: "Sliding window log",
  counter: "Sliding window counter",
};
const [X0, W, AXIS, BAND_TOP, BAND_BOTTOM] = [24, 352, 62, 6, 44];
type Alg = keyof typeof ALGS;
type Slider = "limit" | "burst";

const x = (ms: number) => Number((X0 + (ms / 10000) * W).toFixed(2));
const grid = (y1: number, y2: number) =>
  Array.from({ length: 11 }, (_, s) => x(s * 1000))
    .map(
      gx => `<line class="grid" x1="${gx}" x2="${gx}" y1="${y1}" y2="${y2}"/>`,
    )
    .join("");

function simulate(alg: Alg, limit: number, burst: number) {
  const accepted: number[] = [];
  const decisions: boolean[] = [];
  const tokensAfter: number[] = [];
  let tokens = burst;
  let last = 0;
  const inWindow = (t: number, w: number) =>
    accepted.filter(a => Math.floor(a / 1000) === w && a <= t).length;
  const estimate = (t: number) => {
    const w = Math.floor(t / 1000);
    return inWindow(t, w - 1) * (1 - (t % 1000) / 1000) + inWindow(t, w);
  };
  for (const t of TIMES) {
    let pass: boolean;
    if (alg === "token") {
      tokens = Math.min(burst, tokens + ((t - last) * limit) / 1000);
      last = t;
      pass = tokens >= 1;
      if (pass) tokens -= 1;
      tokensAfter.push(tokens);
    } else if (alg === "fixed") {
      pass = inWindow(t, Math.floor(t / 1000)) < limit;
    } else if (alg === "log") {
      pass = accepted.filter(a => a > t - 1000).length < limit;
    } else {
      pass = estimate(t) + 1 <= limit;
    }
    decisions.push(pass);
    if (pass) accepted.push(t);
  }
  const state = (s: number) => {
    if (alg === "token") {
      const i = TIMES.findLastIndex(t => t <= s);
      if (i < 0) return burst;
      return Math.min(burst, tokensAfter[i] + ((s - TIMES[i]) * limit) / 1000);
    }
    if (alg === "fixed") return inWindow(s, Math.floor(s / 1000));
    if (alg === "log")
      return accepted.filter(a => a <= s && a > s - 1000).length;
    return estimate(s);
  };
  let busiest = 0;
  let from = 0;
  for (const a of accepted) {
    const n = accepted.filter(b => b >= a && b < a + 1000).length;
    if (n > busiest) [busiest, from] = [n, a];
  }
  return { decisions, accepted: accepted.length, state, busiest, from };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  label[aria-disabled="true"] { opacity: 0.45; }
  input { width: 6.5rem; accent-color: var(--accent); }
  input[aria-disabled="true"] { cursor: not-allowed; }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { display: inline-block; min-width: 2ch; color: var(--text); font-variant-numeric: tabular-nums; }
  svg { display: block; width: 100%; height: auto; shape-rendering: crispEdges; }
  .cap { margin: 0 0 0.3rem; min-height: 1.5em; color: var(--text); }
  .band-cap { margin-top: 0.5rem; }
  .ticks { position: relative; height: 1.7em; color: var(--muted); font-size: 0.6875rem; }
  .ticks span { position: absolute; top: 0.2em; transform: translateX(-50%); }
  .grid { stroke: var(--chart-grid); stroke-width: 1; }
  .axis { stroke: var(--border-strong); stroke-width: 1; }
  .ok { fill: var(--series-1); }
  .no { fill: none; stroke: var(--text-2); stroke-width: 1; }
  .span { fill: none; stroke: var(--attention); stroke-width: 1.5; stroke-dasharray: 4 3; }
  .limit { stroke: var(--text-2); stroke-width: 1; stroke-dasharray: 2 3; }
  .state { fill: none; stroke: var(--series-3); stroke-width: 1.5; shape-rendering: geometricPrecision; }
  .legend { display: flex; flex-wrap: wrap; gap: 0.25rem 1.25rem; margin: 0.6rem 0 0; padding: 0; list-style: none; }
  .legend i { display: inline-block; width: 8px; height: 8px; margin-right: 0.4rem; vertical-align: middle; }
  .i-ok { background: var(--series-1); }
  .i-no { box-shadow: inset 0 0 0 1px var(--text-2); }
  .i-span { box-shadow: inset 0 0 0 1.5px var(--attention); }
  .legend i.i-state { height: 2px; background: var(--series-3); }
  .readout { min-height: 6em; margin: 0.8rem 0 0; padding-top: 0.6rem; border-top: 1px solid var(--border); color: var(--text); }
  @container (max-width: 30rem) { .readout { min-height: 9em; } .band-cap { min-height: 3em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>algorithm <select>${Object.entries(ALGS)
      .map(([value, name]) => `<option value="${value}">${name}</option>`)
      .join("")}</select></label>
    <label>limit <input type="range" name="limit" min="3" max="8" step="1" value="4" aria-label="Limit, requests per second"> <output data-for="limit"></output>/s</label>
    <label class="burst">bucket size <input type="range" name="burst" min="1" max="10" step="1" value="4" aria-label="Bucket size, tokens"> <output data-for="burst"></output></label>
  </div>
  <p class="cap busy"></p>
  <svg class="lanes" viewBox="0 0 400 108" role="img"></svg>
  <p class="cap band-cap"></p>
  <svg class="band" viewBox="0 0 400 48" aria-hidden="true"></svg>
  <div class="ticks" aria-hidden="true">${[0, 2, 4, 6, 8, 10]
    .map(s => `<span style="left: ${x(s * 1000) / 4}%">${s}s</span>`)
    .join("")}</div>
  <ul class="legend">
    <li><i class="i-ok"></i>let through (above the line)</li>
    <li><i class="i-no"></i>rejected (below the line)</li>
    <li><i class="i-span"></i>busiest one-second span</li>
    <li><i class="i-state"></i>limiter state</li>
  </ul>
  <p class="readout" role="status"></p>`;

class RateLimitTimeline extends HTMLElement {
  declare parts: {
    select: HTMLSelectElement;
    limit: HTMLInputElement;
    burst: HTMLInputElement;
    burstLabel: HTMLElement;
    svg: SVGSVGElement;
    band: SVGSVGElement;
    busy: HTMLElement;
    bandCap: HTMLElement;
    readout: HTMLElement;
    outs: HTMLOutputElement[];
  };
  declare alg: Alg;
  /** Requests per second. */
  declare limit: number;
  /** Token bucket size. */
  declare burst: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const $ = <T extends Element = HTMLElement>(selector: string) =>
      root.querySelector<T>(selector)!;
    this.parts = {
      select: $<HTMLSelectElement>("select"),
      limit: $<HTMLInputElement>('input[name="limit"]'),
      burst: $<HTMLInputElement>('input[name="burst"]'),
      burstLabel: $(".burst"),
      svg: $<SVGSVGElement>(".lanes"),
      band: $<SVGSVGElement>(".band"),
      busy: $(".busy"),
      bandCap: $(".band-cap"),
      readout: $(".readout"),
      outs: [...root.querySelectorAll("output")],
    };
    const initial = this.getAttribute("algorithm");
    this.alg = Object.hasOwn(ALGS, initial!) ? (initial as Alg) : "token";
    this.parts.select.value = this.alg;
    this.limit = 4;
    this.burst = 4;
    this.render();
    root.addEventListener("change", event => {
      if (event.target !== this.parts.select) return;
      this.alg = (event.target as HTMLSelectElement).value as Alg;
      this.render();
    });
    root.addEventListener("input", event => {
      const input = event.target as HTMLInputElement;
      if (input.tagName !== "INPUT") return;
      if (input.getAttribute("aria-disabled") === "true") {
        input.value = String(this[input.name as Slider]);
        return;
      }
      this[input.name as Slider] = Number(input.value);
      this.render();
    });
  }

  render() {
    const { alg, limit, burst } = this;
    const run = simulate(alg, limit, burst);
    const stacks = new Map();
    const marks = TIMES.map((t, i) => {
      const bin = Math.floor(t / 250);
      const key = `${bin}:${run.decisions[i]}`;
      const k = stacks.get(key) ?? 0;
      stacks.set(key, k + 1);
      const left = x(bin * 250) + 1;
      return run.decisions[i]
        ? `<rect class="ok" x="${left}" y="${AXIS - 8 * (k + 1)}" width="7" height="7"/>`
        : `<rect class="no" x="${left + 0.5}" y="${AXIS + 2.5 + 8 * k}" width="6" height="6"/>`;
    }).join("");
    const top = alg === "token" ? burst : limit;
    const scale = (BAND_BOTTOM - BAND_TOP) / top;
    const y = (v: number) =>
      Number((BAND_BOTTOM - Math.min(v, top) * scale).toFixed(2));
    const points = Array.from({ length: 401 }, (_, i) => {
      const s = i * 25;
      return `${i ? "L" : "M"}${x(s)} ${y(run.state(s))}`;
    }).join("");
    const bandLabel = {
      token: `tokens left (bucket holds ${burst}); empty means reject`,
      fixed: `count in this one-second window (limit ${limit})`,
      log: `count in the last second (limit ${limit})`,
      counter: `weighted estimate of the last second (limit ${limit})`,
    }[alg];
    const ly = alg === "token" ? y(1) : BAND_TOP;
    const limitLine = `<line class="limit" x1="${X0}" x2="${X0 + W}" y1="${ly}" y2="${ly}"/>`;
    const bin = (ms: number) => Math.floor(ms / 250) * 250;
    const sx = x(bin(run.from));
    const sw = x(bin(run.from + 999) + 250) - sx;
    this.parts.svg.innerHTML = `${grid(4, 108)}
      <line class="axis" x1="${X0}" x2="${X0 + W}" y1="${AXIS + 0.5}" y2="${AXIS + 0.5}"/>
      ${marks}
      <rect class="span" x="${sx}" y="12" width="${sw}" height="${AXIS - 11}"/>`;
    this.parts.band.innerHTML = `${grid(0, 48)}
      <line class="axis" x1="${X0}" x2="${X0 + W}" y1="${BAND_BOTTOM + 0.5}" y2="${BAND_BOTTOM + 0.5}"/>
      ${limitLine}<path class="state" d="${points}"/>`;
    this.parts.busy.textContent = `busiest second: ${run.busiest} let through, limit ${limit}`;
    this.parts.bandCap.textContent = bandLabel;
    this.parts.svg.setAttribute(
      "aria-label",
      `${ALGS[alg]} at ${limit} per second: ${run.accepted} of ${TIMES.length} requests let through.`,
    );

    const tokenOnly = alg !== "token";
    this.parts.burst.setAttribute("aria-disabled", String(tokenOnly));
    this.parts.burstLabel.setAttribute("aria-disabled", String(tokenOnly));
    this.parts.outs[0].textContent = String(limit);
    this.parts.outs[1].textContent = String(burst);

    const over = run.busiest - limit;
    const why =
      over <= 0
        ? "within the limit."
        : {
            token: `${over} over the rate: tokens saved while the client was quiet, spent at once (at most ${burst} + ${limit}).`,
            fixed: `${over} over the limit: the span straddles a window boundary, and each window granted its own ${limit}.`,
            counter: `${over} over the limit: the estimate assumes the previous window's requests were spread evenly.`,
            log: "",
          }[alg];
    const extra = alg === "token" ? `, bucket of ${burst}` : "";
    this.parts.readout.textContent = `${ALGS[alg]}, ${limit} per second${extra}: ${run.accepted} of ${TIMES.length} requests let through, ${TIMES.length - run.accepted} rejected. The busiest one-second span let through ${run.busiest} — ${why}`;
  }
}

customElements.define("gr-rate-limit-timeline", RateLimitTimeline);
