/**
 * <gr-producer-queue> — a producer, a queue, and a consumer on a fixed 60-second
 * timeline. The reader sets both rates, the capacity, and the policy when full,
 * and sees the depth, the oldest item's age, the seconds in which items were
 * lost or the producer was held back, and the producer's average rate.
 *
 * Attributes: `producer`, `consumer` (items per second), `capacity` (a number
 * or `unbounded`), `policy` (`block`, `newest`, `oldest`). Contract:
 * docs/figures.md. Deterministic: whole items in one-second ticks.
 */
const SECONDS = 60;
const RATES = [4, 6, 8, 10, 12];
type Option = [value: number | string, name: string];

const CAPACITIES = [10, 20, 40].map((c): Option => [c, `${c} items`]);
const POLICIES = {
  block: "block the producer",
  newest: "drop the newest",
  oldest: "drop the oldest",
};
const SCALE = [5, 10, 15, 25, 50, 100, 200, 300, 400, 500];
const W = 340;
const X0 = 30;
const PLOT = W - X0 - 8;
const DEPTH = { top: 24, height: 78 };
const MARKS = 128;
const AGE = { top: 166, height: 78 };

type Policy = keyof typeof POLICIES | "none";
type Settings = {
  producer: number;
  consumer: number;
  capacity: number;
  policy: Policy;
};

function simulate({ producer, consumer, capacity, policy }: Settings) {
  /** Items that arrived in the same second share one entry. */
  const queue: { at: number; n: number }[] = [];
  let size = 0;
  let accepted = 0;
  let lost = 0;
  let fullAt: number | null = null;
  const depth = [];
  const age = [];
  const held = [];
  for (let t = 0; t < SECONDS; t++) {
    for (let serve = consumer; serve > 0 && queue.length;) {
      const take = Math.min(serve, queue[0].n);
      queue[0].n -= take;
      size -= take;
      serve -= take;
      if (queue[0].n === 0) queue.shift();
    }
    const room = capacity - size;
    let admit = producer;
    let refused = 0;
    if (producer > room && policy !== "oldest") {
      admit = room;
      refused = producer - room;
    }
    if (admit > 0) queue.push({ at: t, n: admit });
    size += admit;
    accepted += admit;
    while (size > capacity) {
      const evict = Math.min(size - capacity, queue[0].n);
      queue[0].n -= evict;
      size -= evict;
      refused += evict;
      if (queue[0].n === 0) queue.shift();
    }
    if (policy !== "block") lost += refused;
    if (fullAt === null && size >= capacity) fullAt = t + 1;
    depth.push(size);
    age.push(queue.length ? t - queue[0].at : 0);
    held.push(refused);
  }
  return { depth, age, held, accepted, lost, fullAt, size };
}

const scale = (max: number) => SCALE.find(step => step >= max) ?? max;
const x = (t: number) => X0 + (t * PLOT) / SECONDS;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr)); gap: 0.6rem 1rem; align-items: end; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.2rem; color: var(--text); }
  select { width: 100%; }
  .readout { margin: 0 0 0.9rem; min-height: 4.5em; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 1fr) 13rem; gap: 1.25rem; align-items: start; }
  svg { display: block; width: 100%; height: auto; shape-rendering: crispEdges; }
  .axis { stroke: var(--border-strong); stroke-width: 1; }
  .grid { stroke: var(--chart-grid); stroke-width: 1; }
  .cap { stroke: var(--text-2); stroke-width: 1; stroke-dasharray: 4 3; }
  .bar { fill: var(--series-1); }
  .line { fill: none; stroke: var(--series-2); stroke-width: 2; shape-rendering: geometricPrecision; }
  .end { fill: var(--series-2); }
  .lost { fill: var(--critical); }
  .blocked { fill: none; stroke: var(--attention); stroke-width: 1.5; }
  text { fill: var(--text-2); font: 11px var(--font-mono); }
  .title { fill: var(--text); text-transform: uppercase; letter-spacing: 0.06em; }
  dl { margin: 0; display: grid; gap: 0.45rem; font-variant-numeric: tabular-nums; }
  dt { color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; font-size: 0.6875rem; }
  dd { margin: 0; color: var(--text); }
  @media (max-width: 40rem) { .stage { grid-template-columns: minmax(0, 1fr); } dl { grid-template-columns: repeat(2, minmax(0, 1fr)); } .readout { min-height: 7.5em; } }
  @media print { .controls { display: none; } }
`);

const select = (key: string, text: string, options: Option[]) =>
  `<label>${text}<select data-key="${key}">${options
    .map(([value, name]) => `<option value="${value}">${name}</option>`)
    .join("")}</select></label>`;

const perSecond = (rates: number[]) =>
  rates.map((r): Option => [r, `${r} items/s`]);
const CONTROLS: [key: string, text: string, options: Option[]][] = [
  ["producer", "producer rate", perSecond(RATES)],
  ["consumer", "consumer rate", perSecond(RATES.slice(0, 4))],
  ["capacity", "queue capacity", [...CAPACITIES, ["unbounded", "unbounded"]]],
  ["policy", "when full", Object.entries(POLICIES)],
];
const STATS = Object.entries({
  offered: "offered",
  accepted: "accepted",
  rate: "producer's average rate",
  lost: "items lost",
  depth: "queue at 60 s",
  age: "oldest item at 60 s",
});

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${CONTROLS.map(control => select(...control)).join("")}
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <svg viewBox="0 0 ${W} 262" role="img"></svg>
    <dl>${STATS.map(([key, name]) => `<div><dt>${name}</dt><dd data-out="${key}"></dd></div>`).join("")}</dl>
  </div>`;

class ProducerQueue extends HTMLElement {
  declare controls: Record<string, HTMLSelectElement>;
  declare svg: SVGSVGElement;
  declare readout: HTMLElement;
  /** The stat cells, by their `data-out` key. */
  declare out: Record<string, HTMLElement>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.controls = Object.fromEntries(
      [...root.querySelectorAll("select")].map(s => [s.dataset.key!, s]),
    );
    const defaults = { producer: 10, consumer: 6, capacity: 20, policy: "" };
    for (const [key, control] of Object.entries(this.controls)) {
      const value =
        this.getAttribute(key) ??
        String(defaults[key as keyof typeof defaults]);
      if ([...control.options].some(o => o.value === value)) {
        control.value = value;
      }
    }
    this.svg = root.querySelector("svg")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.out = Object.fromEntries(
      [...root.querySelectorAll<HTMLElement>("[data-out]")].map(e => [
        e.dataset.out!,
        e,
      ]),
    );
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const c = this.controls;
    const unbounded = c.capacity.value === "unbounded";
    const settings: Settings = {
      producer: Number(c.producer.value),
      consumer: Number(c.consumer.value),
      capacity: unbounded ? Infinity : Number(c.capacity.value),
      policy: unbounded ? "none" : (c.policy.value as Policy),
    };
    c.policy.setAttribute("aria-disabled", String(unbounded));
    const run = simulate(settings);
    const { producer, consumer, capacity, policy } = settings;
    const lastAge = run.age.at(-1);

    const top = Math.max(unbounded ? 0 : capacity + 1, ...run.depth);
    const [depthMax, ageMax] = [scale(top), scale(Math.max(...run.age, 1))];
    const yDepth = (v: number) => DEPTH.top + DEPTH.height * (1 - v / depthMax);
    const yAge = (v: number) => AGE.top + AGE.height * (1 - v / ageMax);
    const step = PLOT / SECONDS;
    const bars = run.depth
      .map((d, t) => {
        const h = DEPTH.top + DEPTH.height - yDepth(d);
        return h > 0
          ? `<rect class="bar" x="${(x(t) + 0.5).toFixed(2)}" y="${yDepth(d).toFixed(2)}" width="${(step - 1).toFixed(2)}" height="${h.toFixed(2)}"/>`
          : "";
      })
      .join("");
    const kind = policy === "block" ? "blocked" : "lost";
    const marks = run.held
      .map((n, t) => {
        const at = (x(t) + step / 2 - 2).toFixed(2);
        return n
          ? `<rect class="${kind}" x="${at}" y="${MARKS - 2}" width="4" height="4"/>`
          : "";
      })
      .join("");
    const points = run.age
      .map((a, t) => `${(x(t) + step / 2).toFixed(2)},${yAge(a).toFixed(2)}`)
      .join(" ");
    const cap = unbounded
      ? `<text x="${W - 8}" y="${DEPTH.top - 6}" text-anchor="end">no capacity limit</text>`
      : `<line class="cap" x1="${X0}" x2="${W - 8}" y1="${yDepth(capacity)}" y2="${yDepth(capacity)}"/><text x="${W - 8}" y="${DEPTH.top - 6}" text-anchor="end">dashed: capacity ${capacity}</text>`;
    const markLabel =
      {
        block: "outlined: producer held back",
        none: "nothing is ever refused",
      }[policy as "block" | "none"] ?? "filled: items lost";
    const axis = (y: number, height: number, max: number, unit: string) =>
      `<line class="grid" x1="${X0}" x2="${W - 8}" y1="${y}" y2="${y}"/>` +
      `<line class="axis" x1="${X0}" x2="${W - 8}" y1="${y + height}" y2="${y + height}"/>` +
      `<text x="${X0 - 4}" y="${y + 3}" text-anchor="end">${max}</text>` +
      `<text x="${X0 - 4}" y="${y + height + 3}" text-anchor="end">0</text>` +
      `<text x="${X0}" y="${y - 6}" class="title">${unit}</text>`;

    this.svg.setAttribute(
      "aria-label",
      `Over 60 seconds the queue reaches ${run.size} items and its oldest item has waited ${lastAge} seconds.`,
    );
    this.svg.innerHTML =
      axis(DEPTH.top, DEPTH.height, depthMax, "queue depth, items") +
      bars +
      cap +
      `<text x="${X0}" y="${MARKS - 8}">${markLabel}</text>` +
      `<line class="grid" x1="${X0}" x2="${W - 8}" y1="${MARKS}" y2="${MARKS}"/>` +
      marks +
      axis(AGE.top, AGE.height, ageMax, "age of oldest item, s") +
      `<polyline class="line" points="${points}"/>` +
      `<rect class="end" x="${(x(SECONDS - 1) + step / 2 - 3).toFixed(2)}" y="${(yAge(lastAge!) - 3).toFixed(2)}" width="6" height="6"/>` +
      `<text x="${X0}" y="${AGE.top + AGE.height + 14}">0 s</text>` +
      `<text x="${W - 8}" y="${AGE.top + AGE.height + 14}" text-anchor="end">60 s</text>`;

    const rate = (run.accepted / SECONDS).toFixed(1);
    this.out.offered.textContent = `${producer * SECONDS} (${producer}/s)`;
    this.out.accepted.textContent = String(run.accepted);
    this.out.rate.textContent = `${rate}/s of ${producer}/s`;
    this.out.lost.textContent = String(run.lost);
    this.out.depth.textContent = unbounded
      ? `${run.size} items`
      : `${run.size} of ${capacity}`;
    this.out.age.textContent = `waited ${lastAge} s`;

    const full = `The queue is full at ${run.fullAt} s.`;
    this.readout.textContent =
      producer <= consumer
        ? `The consumer keeps up with the producer, so the queue never holds more than ${Math.max(...run.depth)} items and nothing is refused. No policy is needed.`
        : {
            none: `Nothing is refused, so the queue grows by ${producer - consumer} items every second. By 60 s it holds ${run.size} items and the oldest has waited ${lastAge} s — and both are still climbing.`,
            block: `${full} From then on the producer is held to the consumer's pace: ${consumer}/s instead of ${producer}/s. Nothing is lost, and the wait stays at ${lastAge} s.`,
            newest: `${full} After that each new item that finds no room is refused: ${run.lost} lost. The wait stays flat at ${lastAge} s.`,
            oldest: `${full} After that the oldest items are evicted to make room: ${run.lost} lost, but what stays is the freshest data, ${lastAge} s old at most.`,
          }[policy];
  }
}

customElements.define("gr-producer-queue", ProducerQueue);
