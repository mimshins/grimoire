/**
 * <gr-fan-out-tail> — how a rare slow backend call becomes a common slow user
 * request. A user request fans out to N backend calls and waits for the
 * slowest; the reader sets N and the share of slow calls and sees both latency
 * distributions, their percentiles, and the share of requests that hit at
 * least one slow call, counted against 1 − (1 − p)^N.
 *
 * The model and the seed match `scripts/experiments/tail-latency.ts`: a fast
 * call is log-normal (median 10 ms, sigma 0.4), a slow call is 100 ms plus an
 * exponential time (mean 150 ms). Distributions and percentiles are exact from
 * F(x)^N; the slow share is counted over 10,000 seeded requests.
 *
 * Attributes: `calls` (initial N, 1–100), `slow` (initial slow share in %:
 * 0.1, 1, or 5). Authoring contract: docs/figures.md. Every row and readout has
 * a reserved size, so operating the figure moves nothing.
 */
const MEDIAN = 10;
const SIGMA = 0.4;
const SLOW_FLOOR = 100;
const SLOW_MEAN = 150;
const REQUESTS = 10_000;
const SEED = 42;
const SLOW_OPTIONS = [0.1, 1, 5];
const EDGES = [0, 5, 10, 20, 50, 100, 200, 500, 1000, Infinity];
const BINS = EDGES.slice(0, -1).map((low, i) =>
  EDGES[i + 1] === Infinity ? `≥ ${low} ms` : `${low}–${EDGES[i + 1]} ms`,
);

/** One histogram row: its bar, and the share written beside it. */
type Row = { fill: HTMLElement; value: Element };

function erf(x: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y =
    1 -
    t *
      (0.254829592 +
        t *
          (-0.284496736 +
            t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) *
      Math.exp(-x * x);
  return x < 0 ? -y : y;
}

const cdf = (x: number, p: number) => {
  if (x <= 0) return 0;
  if (x === Infinity) return 1;
  const fast = 0.5 * (1 + erf(Math.log(x / MEDIAN) / (SIGMA * Math.SQRT2)));
  const slow = x > SLOW_FLOOR ? 1 - Math.exp(-(x - SLOW_FLOOR) / SLOW_MEAN) : 0;
  return (1 - p) * fast + p * slow;
};

function quantile(q: number, p: number) {
  let lo = Math.log(0.1);
  let hi = Math.log(100_000);
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (cdf(Math.exp(mid), p) < q) lo = mid;
    else hi = mid;
  }
  return Math.exp(hi);
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function simulatedSlowShare(n: number, p: number) {
  const random = mulberry32(SEED);
  let slow = 0;
  for (let r = 0; r < REQUESTS; r++) {
    let hit = false;
    for (let c = 0; c < n; c++) if (random() < p) hit = true;
    if (hit) slow++;
  }
  return slow / REQUESTS;
}

const ms = (value: number) =>
  value < 10 ? value.toFixed(1) : String(Math.round(value));
const pct = (value: number) => (value * 100).toFixed(1);
const share = (value: number) =>
  value <= 0 ? "0%" : value < 0.0005 ? "<0.1%" : `${pct(value)}%`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1.25rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); color: var(--text); }
  .calls { display: flex; flex: 1 1 14rem; gap: 0.6rem; align-items: center; }
  input { flex: 1 1 8rem; max-width: 18rem; margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { min-width: 3ch; font-weight: 600; font-variant-numeric: tabular-nums; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .stage { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.25rem 1.5rem; }
  h4 { margin: 0 0 0.5rem; font: 600 0.6875rem/1.4 var(--font-mono); color: var(--text); text-transform: uppercase; letter-spacing: 0.06em; min-height: 2.8em; }
  .row { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr) 3.6rem; gap: 0.5rem; align-items: center; height: 1.15rem; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .row span:last-child { text-align: right; color: var(--text); }
  .track { height: 0.6rem; background: var(--chart-cell); }
  .fill { height: 100%; width: 0; }
  .call .fill { background: var(--series-1); }
  .user .fill, .sim .fill { background: var(--series-2); }
  .formula .fill { background: var(--muted); }
  .divide { margin: 0.2rem 0; padding-top: 0.2rem; border-top: 1px dashed var(--border-strong); color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; font-size: 0.625rem; }
  .pcts { margin: 0.6rem 0 0; color: var(--text); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .shares { margin-top: 1.25rem; padding-top: 1rem; border-top: 1px solid var(--border); }
  .shares .row { grid-template-columns: 15rem minmax(0, 1fr) 3.6rem; }
  @media (max-width: 34rem) {
    .stage { grid-template-columns: minmax(0, 1fr); }
    .readout { min-height: 7.5em; }
    h4 { min-height: 0; }
    .shares .row { grid-template-columns: 8.5rem minmax(0, 1fr) 3.6rem; height: 2.4rem; white-space: normal; }
  }
  @media print { .controls { display: none; } }
`);

const panel = (kind: string) => `
  <section class="${kind}">
    <h4>${kind === "call" ? "One backend call" : "One user request — the slowest of N calls"}</h4>
    ${BINS.map(
      (label, i) =>
        `${i === 5 ? '<div class="divide">slow: over 100 ms</div>' : ""}<div class="row"><span>${label}</span><div class="track"><div class="fill"></div></div><span></span></div>`,
    ).join("")}
    <p class="pcts"></p>
  </section>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <span class="calls">
      <label for="calls">calls per request</label>
      <input id="calls" type="range" min="1" max="100" step="1">
      <output for="calls"></output>
    </span>
    <label>slow calls <select aria-label="Share of backend calls that are slow">
      ${SLOW_OPTIONS.map(value => `<option value="${value}">${value}%</option>`).join("")}
    </select></label>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">${panel("call")}${panel("user")}</div>
  <div class="shares">
    <div class="row sim"><span>≥ 1 slow call, counted</span><div class="track"><div class="fill"></div></div><span></span></div>
    <div class="row formula"><span>1 − (1 − p)^N, formula</span><div class="track"><div class="fill"></div></div><span></span></div>
  </div>`;

class FanOutTail extends HTMLElement {
  declare parts: {
    range: HTMLInputElement;
    output: HTMLOutputElement;
    select: HTMLSelectElement;
    readout: HTMLElement;
    call: Row[];
    user: Row[];
    callPcts: HTMLElement;
    userPcts: HTMLElement;
    sim: Row;
    formula: Row;
  };
  /** Backend calls per user request. */
  declare n: number;
  /** Probability that one call is slow. */
  declare p: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const rows = (selector: string) =>
      [...root.querySelectorAll(`${selector} .row`)].map(row => ({
        fill: row.querySelector<HTMLElement>(".fill")!,
        value: row.lastElementChild!,
      }));
    this.parts = {
      range: root.querySelector("input")!,
      output: root.querySelector("output")!,
      select: root.querySelector("select")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      call: rows(".call"),
      user: rows(".user"),
      callPcts: root.querySelector<HTMLElement>(".call .pcts")!,
      userPcts: root.querySelector<HTMLElement>(".user .pcts")!,
      sim: rows(".shares")[0],
      formula: rows(".shares")[1],
    };

    const calls = Number(this.getAttribute("calls") ?? 10);
    const slow = Number(this.getAttribute("slow") ?? 1);
    this.n = Math.max(1, Math.min(100, Math.round(calls) || 10));
    this.p = (SLOW_OPTIONS.includes(slow) ? slow : 1) / 100;
    this.parts.range.value = String(this.n);
    this.parts.select.value = String(this.p * 100);
    this.render();

    this.parts.range.addEventListener("input", () => {
      this.n = Number(this.parts.range.value);
      this.render();
    });
    this.parts.select.addEventListener("change", () => {
      this.p = Number(this.parts.select.value) / 100;
      this.render();
    });
  }

  render() {
    const { n, p, parts } = this;
    const bins = (power: number) =>
      BINS.map(
        (_, i) => cdf(EDGES[i + 1], p) ** power - cdf(EDGES[i], p) ** power,
      );
    const draw = (rowsOf: Row[], values: number[]) =>
      rowsOf.forEach((row, i) => {
        row.fill.style.width = `${Math.min(100, values[i] * 100)}%`;
        row.value.textContent = share(values[i]);
      });
    draw(parts.call, bins(1));
    draw(parts.user, bins(n));

    const pcts = (power: number) =>
      (
        [
          ["p50", 0.5],
          ["p99", 0.99],
          ["p99.9", 0.999],
        ] as const
      )
        .map(([name, q]) => `${name} ${ms(quantile(q ** (1 / power), p))}`)
        .join(" · ") + " ms";
    parts.callPcts.textContent = pcts(1);
    parts.userPcts.textContent = pcts(n);

    const counted = simulatedSlowShare(n, p);
    const formula = 1 - (1 - p) ** n;
    draw([parts.sim, parts.formula], [counted, formula]);

    parts.output.textContent = String(n);
    const median = ms(quantile(0.5 ** (1 / n), p));
    const plural = n === 1 ? "call" : "calls";
    parts.readout.textContent = `${n} ${plural} per request, ${p * 100}% of calls slow: ${pct(counted)}% of user requests wait on at least one slow call (the formula says ${pct(formula)}%). Their median is ${median} ms; one call's is ${ms(quantile(0.5, p))} ms.`;
  }
}

customElements.define("gr-fan-out-tail", FanOutTail);
