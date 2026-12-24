/**
 * <gr-reconnect-wave> — 30 clients reconnect, under a chosen policy, to a
 * server restarted at tick 0. It completes `capacity` connections a tick and
 * falls over (down 3 ticks, everyone dropped) when a tick brings more than
 * twice that; the admission ramp refuses the excess instead, under a limit that
 * grows over 5 ticks. Same seeded model as
 * scripts/experiments/thundering-herd.ts. Contract: docs/figures.md — fixed
 * axes and a reserved readout, so the figure never shifts.
 */
const CLIENTS = 30;
const TICKS = 60;
const DOWN = 3;
const RAMP = 5;
const SEED = 7;
const window = (tries: number) => Math.min(32, 4 * 2 ** tries);

/** Ticks to wait before the next try, after `tries` failed ones. */
type Delay = (tries: number) => number;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const POLICIES = {
  immediate: () => () => 1,
  fixed: () => () => 3,
  backoff: () => tries => window(tries),
  jitter: i => {
    const random = mulberry32(SEED * 1000 + i);
    return tries => 1 + Math.floor(random() * window(tries));
  },
  "same-seed": () => {
    const random = mulberry32(SEED * 1000);
    return tries => 1 + Math.floor(random() * window(tries));
  },
} satisfies Record<string, (i: number) => Delay>;

type Policy = keyof typeof POLICIES;

function simulate(policy: Policy, capacity: number, ramp: boolean) {
  const clients = Array.from({ length: CLIENTS }, (_, i) => {
    const delay = POLICIES[policy](i);
    return { delay, tries: 0, next: delay(0), on: false };
  });
  const ticks = [];
  let upAt = 0;
  let doneAt: number | null = null;
  for (let t = 0; t < TICKS; t++) {
    const down = t < upAt;
    const limit = ramp
      ? Math.min(capacity, Math.ceil((capacity * (t - upAt + 1)) / RAMP))
      : capacity;
    const trying = clients.filter(c => !c.on && c.next === t);
    const crash = !down && !ramp && trying.length > 2 * capacity;
    const admitted = down || crash ? 0 : Math.min(limit, trying.length);
    trying.forEach((c, i) => {
      if (i < admitted) c.on = true;
      else c.next = t + c.delay(++c.tries);
    });
    if (crash) {
      upAt = t + DOWN + 1;
      for (const c of clients.filter(client => client.on)) {
        c.on = false;
        c.tries = 0;
        c.next = t + c.delay(0);
      }
    }
    const connected = clients.filter(c => c.on).length;
    if (connected === CLIENTS && doneAt === null) doneAt = t;
    ticks.push({
      attempts: trying.length,
      admitted,
      limit: down ? 0 : limit,
      down,
      crash,
      connected,
    });
  }
  return { ticks, doneAt, crashes: ticks.filter(k => k.crash).length };
}

const L = 30;
const STEP = 436 / TICKS;
const TOP = 30;
const BASE = 178;
const LOW_TOP = 214;
const LOW_BASE = 244;
const x = (t: number) => L + t * STEP;
const y = (n: number) => BASE - (n / CLIENTS) * (BASE - TOP);
const yLow = (n: number) => LOW_BASE - (n / CLIENTS) * (LOW_BASE - LOW_TOP);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.75rem; min-height: 6em; color: var(--text); }
  @media (max-width: 34rem) { .readout { min-height: 9em; } svg text { font-size: 15px; } }
  svg { display: block; width: 100%; height: auto; }
  text { font: 11px var(--font-mono); fill: var(--text-2); }
  .grid { stroke: var(--chart-grid); stroke-width: 1; }
  .down { fill: var(--well); }
  .ok { fill: var(--series-1); }
  .refused { fill: none; stroke: var(--series-2); stroke-width: 1; }
  .limit { fill: none; stroke: var(--text); stroke-width: 1.5; stroke-dasharray: 4 2; }
  .over { stroke: var(--critical); stroke-width: 1; stroke-dasharray: 1 3; }
  .line { fill: none; stroke: var(--series-1); stroke-width: 2; }
  .crash { fill: var(--critical); font-weight: 600; text-anchor: middle; }
  .key { list-style: none; display: flex; flex-wrap: wrap; gap: 0.25rem 1rem; margin: 0.75rem 0 0; padding: 0; }
  .key li { display: inline-flex; gap: 0.4rem; align-items: center; }
  .key i { display: inline-block; width: 10px; height: 10px; box-sizing: border-box; }
  .k-ok { background: var(--series-1); }
  .k-refused { border: 1px solid var(--series-2); }
  .key .k-limit { height: 0; border-top: 2px dashed var(--text); }
  .key .k-over { height: 0; border-top: 2px dotted var(--critical); }
  .k-down { background: var(--well); border: 1px solid var(--border); }
  .crash-key { color: var(--critical); }
  @media print { .controls { display: none; } }
`);

const POLICY: [id: Policy, text: string][] = [
  ["immediate", "immediately"],
  ["fixed", "after a fixed delay"],
  ["backoff", "with exponential backoff"],
  ["jitter", "with backoff + full jitter"],
  ["same-seed", "with jitter, same seed"],
];
const options = (list: string[][], chosen: string) =>
  list
    .map(
      ([v, text]) =>
        `<option value="${v}"${v === chosen ? " selected" : ""}>${text}</option>`,
    )
    .join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>reconnect <select data-key="policy">${options(POLICY, "immediate")}</select></label>
    <label>capacity <select data-key="capacity">${options(
      [4, 6, 8, 12].map(n => [String(n), `${n} per tick`]),
      "6",
    )}</select></label>
    <label><input type="checkbox" data-key="ramp"> ramp admission after restart</label>
  </div>
  <p class="readout" role="status"></p>
  <svg viewBox="0 0 480 264" role="img"></svg>
  <ul class="key" aria-hidden="true">
    <li><i class="k-ok"></i>admitted</li>
    <li><i class="k-refused"></i>refused</li>
    <li><i class="k-limit"></i>admission limit</li>
    <li><i class="k-over"></i>falls over above</li>
    <li><i class="k-down"></i>server down</li>
    <li><b class="crash-key">×</b>fell over</li>
  </ul>`;

class ReconnectWave extends HTMLElement {
  declare svg: SVGSVGElement;
  declare readout: HTMLElement;
  declare state: { policy: Policy; capacity: number; ramp: boolean };

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.svg = root.querySelector("svg")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.state = { policy: "immediate", capacity: 6, ramp: false };
    root.addEventListener("change", event => {
      const { key } = (event.target as HTMLElement).dataset;
      const { value, checked } = event.target as HTMLInputElement;
      (this.state as Record<string, string | number | boolean>)[key!] =
        key === "ramp" ? checked : key === "capacity" ? Number(value) : value;
      this.render();
    });
    this.render();
  }

  render() {
    const { policy, capacity, ramp } = this.state;
    const { ticks, doneAt, crashes } = simulate(policy, capacity, ramp);
    const peak = Math.max(...ticks.map(k => k.attempts));
    const refused = ticks.reduce((sum, k) => sum + k.attempts - k.admitted, 0);
    const waiting = CLIENTS - ticks.at(-1)!.connected;
    const grid = [0, 10, 20, 30]
      .map(
        n =>
          `<line class="grid" x1="${L}" x2="${x(TICKS)}" y1="${y(n)}" y2="${y(n)}"/><text x="${L - 5}" y="${y(n) + 3}" text-anchor="end">${n}</text>`,
      )
      .join("");
    const axis = [0, 10, 20, 30, 40, 50, 60]
      .map(t => `<text x="${x(t)}" y="260" text-anchor="middle">${t}</text>`)
      .join("");
    const bars = ticks
      .map((k, t) => {
        const bx = (x(t) + 1).toFixed(1);
        const w = (STEP - 2).toFixed(1);
        let out = k.down
          ? `<rect class="down" x="${x(t).toFixed(1)}" y="${TOP}" width="${STEP.toFixed(1)}" height="${BASE - TOP}"/>`
          : "";
        if (k.admitted)
          out += `<rect class="ok" x="${bx}" y="${y(k.admitted)}" width="${w}" height="${BASE - y(k.admitted)}"/>`;
        if (k.attempts > k.admitted)
          out += `<rect class="refused" x="${Number(bx) + 0.5}" y="${y(k.attempts) + 0.5}" width="${Number(w) - 1}" height="${y(k.admitted) - y(k.attempts) - 1}"/>`;
        if (k.crash)
          out += `<text class="crash" x="${x(t) + STEP / 2}" y="${TOP - 4}">×</text>`;
        return out;
      })
      .join("");
    const limit =
      `M${x(0)} ${y(ticks[0].limit)}` +
      ticks.map((k, t) => `V${y(k.limit)}H${x(t + 1)}`).join("");
    const over = ramp
      ? ""
      : `<line class="over" x1="${L}" x2="${x(TICKS)}" y1="${y(2 * capacity)}" y2="${y(2 * capacity)}"/>`;
    const line =
      `M${x(0)} ${yLow(ticks[0].connected)}` +
      ticks.map((k, t) => `V${yLow(k.connected)}H${x(t + 1)}`).join("");

    this.svg.setAttribute(
      "aria-label",
      `Connection attempts per tick over 60 ticks; peak ${peak}, ${refused} refused, the server fell over ${crashes} times.`,
    );
    this.svg.innerHTML = `
      <text x="${L}" y="11">attempts per tick</text>
      ${grid}${bars}${over}<path class="limit" d="${limit}"/>
      <text x="${L}" y="${LOW_TOP - 6}">clients connected</text>
      <line class="grid" x1="${L}" x2="${x(TICKS)}" y1="${LOW_BASE}" y2="${LOW_BASE}"/>
      <line class="grid" x1="${L}" x2="${x(TICKS)}" y1="${LOW_TOP}" y2="${LOW_TOP}"/>
      <text x="${L - 5}" y="${LOW_TOP + 3}" text-anchor="end">30</text>
      <text x="${L - 5}" y="${LOW_BASE + 3}" text-anchor="end">0</text>
      <path class="line" d="${line}"/>${axis}`;

    const name = POLICY.find(([v]) => v === policy)![1];
    const setup = `Reconnect ${name}, capacity ${capacity} per tick${ramp ? ", ramped" : ""}: `;
    const tally = `peak ${peak} a tick, ${refused} refused`;
    let outcome;
    if (crashes && doneAt === null)
      outcome = `the server falls over ${crashes} times as the herd keeps returning (${tally}); the 30 clients never all connect.`;
    else if (crashes)
      outcome = `the server falls over ${crashes} times before the herd spreads out (${tally}); all 30 are connected at tick ${doneAt}.`;
    else if (doneAt === null)
      outcome = `the server stays up (${tally}), but clients still arrive together; ${waiting} wait at tick 59.`;
    else
      outcome = `the server stays up (${tally}); all 30 are connected at tick ${doneAt}.`;
    this.readout.textContent = setup + outcome;
  }
}

customElements.define("gr-reconnect-wave", ReconnectWave);
