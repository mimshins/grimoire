/**
 * <gr-balancer-queues> — one fixed, seeded stream of requests spread over six
 * servers (two at half speed) by a chosen algorithm. Each row draws one
 * server's queue depth over the run; the stats give the p99 latency of
 * successful requests, the error rate, and the slow servers' share. A toggle
 * makes S2 answer every request with an instant error.
 *
 * The model, seed, and algorithms match scripts/experiments/load-balancing.ts,
 * so the numbers here are the ones the entry quotes. Authoring contract:
 * docs/figures.md. Every row and readout has a reserved size.
 */
const SPEED = [1, 1, 1, 1, 0.5, 0.5];
const SERVERS = SPEED.length;
const WORKERS = 4;
const REQUESTS = 3000;
const RATE = 1.5;
const CLIENTS = 40;
const FAILING = 1;
const BUCKETS = 40;
const SCALE = 30;
const POLICIES = {
  "round-robin": "Round robin",
  random: "Random",
  least: "Least outstanding",
  "two-choices": "Two random choices",
  hash: "Hash by client",
};

type Policy = keyof typeof POLICIES;
type Result = {
  /** Latency in ms of successful requests. */
  p99: number;
  /** Percent of requests. */
  errors: number;
  /** Percent of requests, per server. */
  share: number[];
  /** Percent of requests sent to the two slow servers. */
  slow: number;
  /** Queue depth per server, per time bucket. */
  depth: number[][];
  peak: number[];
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

function workload() {
  const rand = mulberry32(2016);
  const weights = Array.from({ length: CLIENTS }, (_, i) => 1 / (i + 1));
  const total = weights.reduce((a, b) => a + b, 0);
  let clock = 0;
  return Array.from({ length: REQUESTS }, () => {
    clock += -Math.log(1 - rand()) / RATE;
    const long = rand() < 0.1;
    const cost = -Math.log(1 - rand()) * (long ? 46 : 6);
    let pick = rand() * total;
    let client = 0;
    while (pick > weights[client] && client < CLIENTS - 1) {
      pick -= weights[client];
      client++;
    }
    return { at: clock, cost, client };
  });
}

const REQUEST_STREAM = workload();
const clientHash = (client: number) =>
  (Math.imul(client + 1, 2654435761) >>> 0) % SERVERS;

function simulate(policy: Policy, failFast: boolean): Result {
  const rand = mulberry32(7);
  const free = SPEED.map(() => new Array(WORKERS).fill(0));
  const finishes = SPEED.map((): number[] => []);
  const done: { s: number; at: number; end: number; error: boolean }[] = [];
  let turn = 0;
  for (const request of REQUEST_STREAM) {
    const t = request.at;
    const busy = finishes.map((list, s) => {
      finishes[s] = list.filter(end => end > t);
      return finishes[s].length;
    });
    let s: number;
    if (policy === "round-robin") s = turn++ % SERVERS;
    else if (policy === "random") s = Math.floor(rand() * SERVERS);
    else if (policy === "least") {
      const low = Math.min(...busy);
      s = [...Array(SERVERS).keys()]
        .map(i => (turn + i) % SERVERS)
        .find(i => busy[i] === low)!;
      turn = s + 1;
    } else if (policy === "two-choices") {
      const a = Math.floor(rand() * SERVERS);
      let b = Math.floor(rand() * (SERVERS - 1));
      if (b >= a) b++;
      s = busy[b] < busy[a] ? b : a;
    } else s = clientHash(request.client);
    const error = failFast && s === FAILING;
    const slots = free[s];
    const w = slots.indexOf(Math.min(...slots));
    const end = Math.max(t, slots[w]) + (error ? 1 : request.cost / SPEED[s]);
    slots[w] = end;
    finishes[s].push(end);
    done.push({ s, at: t, end, error });
  }
  const ok = done
    .filter(r => !r.error)
    .map(r => r.end - r.at)
    .toSorted((a, b) => a - b);
  const span = done.at(-1)!.at;
  const depth = SPEED.map(() => new Array(BUCKETS).fill(0));
  for (const r of done) {
    for (let k = 0; k < BUCKETS; k++) {
      const t = ((k + 0.5) / BUCKETS) * span;
      if (r.at <= t && r.end > t) depth[r.s][k]++;
    }
  }
  const tenth = (n: number) => Math.round((n / done.length) * 1000) / 10;
  const share = SPEED.map((_, s) => tenth(done.filter(r => r.s === s).length));
  return {
    p99: Math.round(ok[Math.min(ok.length - 1, Math.floor(0.99 * ok.length))]),
    errors: tenth(done.filter(r => r.error).length),
    share,
    slow: tenth(done.filter(r => SPEED[r.s] < 1).length),
    depth,
    peak: depth.map(series => Math.max(...series)),
  };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.75rem; margin-bottom: 0.9rem; }
  .stat { border: 1px solid var(--border); padding: 0.35rem 0.5rem; }
  .k { display: block; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; font-size: 0.6875rem; }
  .v { display: block; color: var(--text); font-size: 0.875rem; font-variant-numeric: tabular-nums; }
  .grid { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr) 3.5rem 2.5rem; gap: 0.3rem 0.6rem; align-items: center; font-variant-numeric: tabular-nums; }
  .head { color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; font-size: 0.6875rem; }
  .num { text-align: right; color: var(--text); }
  .name { color: var(--text); white-space: nowrap; }
  .name small { color: var(--muted); font-size: inherit; }
  svg { display: block; width: 100%; height: 24px; background: var(--well); shape-rendering: crispEdges; }
  .bar { fill: var(--series-1); }
  .bar--over { fill: var(--critical); }
  .bar--error { fill: var(--muted); }
  .base { fill: var(--chart-grid); }
  .readout { margin: 0.9rem 0 0; min-height: 6em; color: var(--text); }
  @media (max-width: 30rem) { .grid { grid-template-columns: 5.25rem minmax(0, 1fr) 3.25rem 2rem; gap: 0.3rem 0.4rem; } .stats { gap: 0.4rem; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>algorithm <select>${Object.entries(POLICIES)
      .map(([value, name]) => `<option value="${value}">${name}</option>`)
      .join("")}</select></label>
    <label><input type="checkbox"> S2 fails fast</label>
  </div>
  <div class="stats">
    <div class="stat"><span class="k">p99 latency</span><span class="v" data-v="p99"></span></div>
    <div class="stat"><span class="k">errors</span><span class="v" data-v="errors"></span></div>
    <div class="stat"><span class="k">S5 + S6 share</span><span class="v" data-v="slow"></span></div>
  </div>
  <div class="grid">
    <span class="head">server</span><span class="head">queue depth, 0 to 2 s</span><span class="head num">share</span><span class="head num">peak</span>
    ${SPEED.map(
      (_, s) =>
        `<span class="name" data-name="${s}"></span><svg viewBox="0 0 160 24" preserveAspectRatio="none" role="img" data-strip="${s}"></svg><span class="num" data-share="${s}"></span><span class="num" data-peak="${s}"></span>`,
    ).join("")}
  </div>
  <p class="readout" role="status"></p>`;

class BalancerQueues extends HTMLElement {
  declare root: ShadowRoot;
  declare select: HTMLSelectElement;
  declare toggle: HTMLInputElement;
  /** Finished runs, by policy and fail-fast setting. */
  declare cache: Map<string, Result>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.root = root;
    this.select = root.querySelector("select")!;
    this.toggle = root.querySelector<HTMLInputElement>(
      'input[type="checkbox"]',
    )!;
    this.cache = new Map();
    const initial = this.getAttribute("policy");
    if (Object.hasOwn(POLICIES, initial!)) this.select.value = initial!;
    this.render(null);
    this.select.addEventListener("change", () => this.render("policy"));
    this.toggle.addEventListener("change", () => this.render("fail"));
  }

  result(policy: Policy, failFast: boolean) {
    const key = `${policy}:${failFast}`;
    if (!this.cache.has(key)) this.cache.set(key, simulate(policy, failFast));
    return this.cache.get(key)!;
  }

  render(changed: "policy" | "fail" | null) {
    const policy = this.select.value as Policy;
    const failFast = this.toggle.checked;
    const r = this.result(policy, failFast);
    const $ = (selector: string) => this.root.querySelector(selector)!;
    $('[data-v="p99"]').textContent = `${r.p99} ms`;
    $('[data-v="errors"]').textContent = `${r.errors}%`;
    $('[data-v="slow"]').textContent = `${r.slow}%`;
    SPEED.forEach((speed, s) => {
      const failing = failFast && s === FAILING;
      const note = failing ? "errors" : speed < 1 ? "slow" : "fast";
      $(`[data-name="${s}"]`).innerHTML = `S${s + 1} <small>${note}</small>`;
      $(`[data-share="${s}"]`).textContent = `${r.share[s]}%`;
      $(`[data-peak="${s}"]`).textContent = String(r.peak[s]);
      const bars = r.depth[s]
        .map((d, k) => {
          const h = (Math.min(d, SCALE) / SCALE) * 23;
          const kind = failing ? " bar--error" : d > SCALE ? " bar--over" : "";
          return h
            ? `<rect class="bar${kind}" x="${k * 4}" y="${23 - h}" width="3" height="${h}"/>`
            : "";
        })
        .join("");
      const strip = $(`[data-strip="${s}"]`);
      strip.innerHTML = `<rect class="base" x="0" y="23" width="160" height="1"/>${bars}`;
      strip.setAttribute(
        "aria-label",
        `S${s + 1} queue depth over the run; peak ${r.peak[s]} requests.`,
      );
    });
    const name = POLICIES[policy];
    const deepest = r.peak.indexOf(Math.max(...r.peak));
    let message = `${name}: p99 ${r.p99} ms. Deepest queue: S${deepest + 1}, ${r.peak[deepest]} requests. The slow pair gets ${r.slow}%.`;
    if (failFast) {
      message = `${name} sends S2 ${r.share[FAILING]}% of all requests, every one an error. p99 of the rest: ${r.p99} ms.`;
    } else if (changed === null) {
      message = `${message} Pick another algorithm, or make S2 fail fast.`;
    }
    $(".readout").textContent = message;
  }
}

customElements.define("gr-balancer-queues", BalancerQueues);
