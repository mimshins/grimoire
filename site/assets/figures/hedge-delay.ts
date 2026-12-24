/**
 * <gr-hedge-delay> — 200 requests with and without a hedge. The reader picks
 * when the second copy is sent, whether the replicas' slowness is independent
 * or shared, and the servers' load, and sees every request's latency on a log
 * axis, its p50, p99, and p99.9, and how many extra requests the hedges cost.
 *
 * The model and the seed match `scripts/experiments/request-hedging.ts`: a
 * call is log-normal (median 8 ms, sigma 0.3), plus a slow episode (40 ms plus
 * an exponential time, mean 150 ms) with probability 4%, plus a queueing wait
 * Exp(1) × 8 ms × ρ / (1 − ρ). Each hedge adds load, so ρ becomes ρ × (1 +
 * hedged share), solved to a fixed point and drawn capped at 98%.
 *
 * Authoring contract: docs/figures.md. Dots, markers, and labels are created
 * once and moved in place; every row has a reserved height.
 */
const SEED = 13;
const COUNT = 200;
const CAP = 0.98;
const DELAYS: [string, number | null][] = [
  ["none", null],
  ["p50", 0.5],
  ["p90", 0.9],
  ["p95", 0.95],
  ["p99", 0.99],
];
const LOADS: [string, number][] = [
  ["normal, 30% busy", 0.3],
  ["near saturation, 75% busy", 0.75],
];
const MARKS: [string, number][] = [
  ["p50", 0.5],
  ["p99", 0.99],
  ["p99.9", 0.999],
];
const LO = 3;
const HI = 3000;
const TICKS = [5, 10, 20, 50, 100, 200, 500, 1000, 2000];

type Replica = { base: number; slow: number; queue: number };
type Pair = [Replica, Replica];
type Control = "delay" | "corr" | "load";
type Band = {
  dots: HTMLElement[];
  delay: HTMLDivElement;
  marks: { line: HTMLDivElement; label: HTMLDivElement }[];
  note: HTMLElement;
};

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

function draws(): Pair[] {
  const random = mulberry32(SEED);
  const exp = () => -Math.log(1 - random());
  const normal = () =>
    Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const replica = () => ({
    base: 8 * Math.exp(0.3 * normal()),
    slow: random() < 0.04 ? 40 + 150 * exp() : 0,
    queue: exp(),
  });
  return Array.from({ length: COUNT }, () => [replica(), replica()]);
}

const wait = (rho: number) =>
  (8 * Math.min(rho, CAP)) / (1 - Math.min(rho, CAP));
const latency = (r: Replica, w: number, slow = r.slow) =>
  r.base + slow + r.queue * w;
const rank = (sorted: number[], q: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
const sortUp = (values: number[]) => [...values].toSorted((x, y) => x - y);

function run(
  requests: Pair[],
  hedgeAt: number | null,
  correlated: boolean,
  rho: number,
) {
  const plain = requests.map(([a]) => latency(a, wait(rho)));
  const delay = hedgeAt === null ? Infinity : rank(sortUp(plain), hedgeAt);
  let share = 0;
  for (let i = 0; i < 50; i++) {
    const w = wait(rho * (1 + share));
    share = requests.filter(([a]) => latency(a, w) > delay).length / COUNT;
  }
  const w = wait(rho * (1 + share));
  const hedged = requests.map(([a]) => latency(a, w) > delay);
  const final = requests.map(([a, b], i) =>
    hedged[i]
      ? Math.min(
          latency(a, w),
          delay + latency(b, w, correlated ? a.slow : b.slow),
        )
      : latency(a, w),
  );
  return { plain, final, hedged, delay, share, loaded: rho * (1 + share) };
}

const xOf = (value: number) =>
  Math.max(0, Math.min(100, (Math.log(value / LO) / Math.log(HI / LO)) * 100));
const ms = (value: number) =>
  value < 100 ? value.toFixed(1) : String(Math.round(value));

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); color: var(--text); }
  label { display: inline-flex; gap: 0.45rem; align-items: center; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  h4 { margin: 0 0 0.35rem; font: 600 0.6875rem/1.4 var(--font-mono); color: var(--text); text-transform: uppercase; letter-spacing: 0.06em; }
  h4 span { font-weight: 400; color: var(--text-2); text-transform: none; letter-spacing: 0; }
  .band { position: relative; height: 8.2rem; margin: 0 0.25rem 0.75rem; }
  .strip { position: absolute; inset: 0 0 auto; height: 4.5rem; background: var(--well); border: 1px solid var(--border); }
  .grid { position: absolute; top: 0; bottom: 0; border-left: 1px solid var(--chart-grid); }
  .dot { position: absolute; width: 5px; height: 5px; margin: -2.5px 0 0 -2.5px; box-sizing: border-box; background: var(--series-1); }
  .dot.hedged { background: none; border: 1.5px solid var(--series-2); }
  .delay { position: absolute; top: -0.2rem; height: 4.9rem; border-left: 2px dashed var(--attention); }
  .delay[hidden] { display: none; }
  .mk { position: absolute; top: 0; border-left: 1px solid var(--text); }
  .mk-l { position: absolute; z-index: 1; padding: 0 0.3em; background: var(--surface); white-space: nowrap; color: var(--text); font-variant-numeric: tabular-nums; transform: translateX(-50%); }
  .mk-l.start { transform: none; }
  .mk-l.end { transform: translateX(-100%); }
  .axis { position: relative; height: 1.2rem; margin: 0 0.25rem; border-top: 1px solid var(--border-strong); color: var(--muted); }
  .axis span { position: absolute; top: 0.15rem; transform: translateX(-50%); white-space: nowrap; }
  .axis .unit { right: 0; transform: none; top: 1.25rem; }
  .axis-wrap { height: 2.6rem; }
  @media (max-width: 34rem) { .readout { min-height: 9em; } h4 { min-height: 2.8em; } .axis .minor { display: none; } }
  @media print { .controls { display: none; } }
`);

const band = (kind: string) => `
  <h4>${kind === "before" ? "Without hedging" : "With hedging"} <span></span></h4>
  <div class="band ${kind}">
    <div class="strip">${TICKS.map(t => `<div class="grid" style="left:${xOf(t)}%"></div>`).join("")}</div>
  </div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>hedge after <select data-k="delay" aria-label="When the second copy is sent">${DELAYS.map(([name], i) => `<option value="${i}">${name}</option>`).join("")}</select></label>
    <label>replicas <select data-k="corr" aria-label="Whether slowness is shared"><option value="0">independent</option><option value="1">correlated</option></select></label>
    <label>load <select data-k="load" aria-label="Server utilization">${LOADS.map(([name], i) => `<option value="${i}">${name}</option>`).join("")}</select></label>
  </div>
  <p class="readout" role="status"></p>
  ${band("before")}${band("after")}
  <div class="axis-wrap"><div class="axis">${TICKS.map(t => `<span class="${[20, 200, 2000].includes(t) ? "minor" : ""}" style="left:${xOf(t)}%">${t}</span>`).join("")}<span class="unit">ms, log scale</span></div></div>`;

class HedgeDelay extends HTMLElement {
  declare requests: Pair[];
  /** The chosen index of each select. */
  declare state: Record<Control, number>;
  declare selects: HTMLSelectElement[];
  declare readout: HTMLElement;
  /** The strip without hedging, then the one with it. */
  declare rows: Band[];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.requests = draws();
    this.state = { delay: 3, corr: 0, load: 0 };
    const initial = DELAYS.findIndex(
      ([name]) => name === this.getAttribute("hedge"),
    );
    if (initial >= 0) this.state.delay = initial;
    this.selects = [...root.querySelectorAll("select")];
    this.selects.forEach(select => {
      select.value = String(this.state[select.dataset.k as Control]);
      select.addEventListener("change", () => {
        this.state[select.dataset.k as Control] = Number(select.value);
        this.render();
      });
    });
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.rows = ["before", "after"].map(kind => {
      const host = root.querySelector<HTMLElement>(`.band.${kind}`)!;
      const strip = host.querySelector(".strip")!;
      const dots = this.requests.map((_, i) => {
        const dot = document.createElement("i");
        dot.className = "dot";
        dot.style.top = `${8 + (((i * 7919) % 97) / 96) * 84}%`;
        strip.append(dot);
        return dot;
      });
      const delay = document.createElement("div");
      delay.className = "delay";
      strip.append(delay);
      const marks = MARKS.map((_, tier) => {
        const line = document.createElement("div");
        const label = document.createElement("div");
        line.className = "mk";
        label.className = "mk-l";
        line.style.height = `${4.5 + 0.25 + tier * 1.15}rem`;
        label.style.top = `${4.75 + tier * 1.15}rem`;
        host.append(line, label);
        return { line, label };
      });
      return {
        dots,
        delay,
        marks,
        note: host.previousElementSibling!.querySelector("span")!,
      };
    });
    this.render();
  }

  render() {
    const { delay: d, corr, load } = this.state;
    const [name, hedgeAt] = DELAYS[d];
    const r = run(this.requests, hedgeAt, corr === 1, LOADS[load][1]);
    const sets = [r.plain, r.final];
    const sorted = sets.map(sortUp);
    const extra = r.hedged.filter(Boolean).length;
    this.rows.forEach((row, k) => {
      row.dots.forEach((dot, i) => {
        dot.style.left = `${xOf(sets[k][i])}%`;
        dot.classList.toggle("hedged", k === 1 && r.hedged[i]);
      });
      row.delay.hidden = k === 0 || hedgeAt === null;
      if (hedgeAt !== null) row.delay.style.left = `${xOf(r.delay)}%`;
      row.marks.forEach(({ line, label }, m) => {
        const x = xOf(rank(sorted[k], MARKS[m][1]));
        line.style.left = label.style.left = `${x}%`;
        label.textContent = `${MARKS[m][0]} ${ms(rank(sorted[k], MARKS[m][1]))} ms`;
        label.classList.toggle("start", x < 12);
        label.classList.toggle("end", x > 82);
      });
    });
    this.rows[0].note.textContent = `· ${COUNT} requests sent`;
    this.rows[1].note.textContent =
      hedgeAt === null
        ? "· no hedges sent"
        : `· ${COUNT + extra} sent (+${((extra / COUNT) * 100).toFixed(1)}%)`;

    const [b, a] = sorted;
    const p = (q: number) => [ms(rank(b, q)), ms(rank(a, q))];
    let text;
    if (hedgeAt === null) {
      text = `No hedges: each request is one copy. Median ${p(0.5)[0]} ms, p99 ${p(0.99)[0]} ms, slowest ${p(0.999)[0]} ms.`;
    } else {
      text = `Hedge after the ${name} (${ms(r.delay)} ms): ${extra} of ${COUNT} requests sent a second copy. p99 ${p(0.99)[0]} → ${p(0.99)[1]} ms; median ${p(0.5)[0]} → ${p(0.5)[1]} ms.`;
      if (r.loaded >= 1)
        text += ` The hedges' own load slows every queue, so more requests pass the delay: the servers would need ${Math.round(r.loaded * 100)}% of capacity. Drawn at 98% busy.`;
      else if (corr === 1)
        text +=
          " The second replica shares the slow episode, so a slow request stays slow.";
    }
    this.readout.textContent = text;
  }
}

customElements.define("gr-hedge-delay", HedgeDelay);
