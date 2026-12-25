/**
 * A toy model of one connection with limited bandwidth, used by the Loading
 * Priorities entry. The server always sends the highest priority that has
 * arrived, and resources of equal priority share the link. The figure
 * `site/assets/figures/load-waterfall.ts` runs the same model: keep them equal.
 *
 * Run: node scripts/experiments/loading-priorities.ts
 */
const RTT = 200; // ms
const BANDWIDTH = 0.2; // KB per ms, about 1.6 Mbit/s
const RENDER = 300; // ms of parsing and script work before the first layout
const LOW = 0;
const HIGH = 1;
const HIGHEST = 2;

type Options = {
  hero: "img" | "css" | "lazy";
  defer?: boolean;
  preload?: boolean;
  high?: boolean;
  lazyRest?: boolean;
};

type Resource = {
  name: string;
  left: number;
  level: number;
  /** When the request reaches the server, or null while undiscovered. */
  at: number | null;
  done: number | null;
};

function load(options: Options) {
  const { hero, defer, preload, high, lazyRest } = options;
  const make = (name: string, size: number, level: number): Resource => ({
    name,
    left: size,
    level,
    at: RTT,
    done: null,
  });
  const css = make("app.css", 30, HIGHEST);
  const app = make("app.js", 160, defer ? LOW : HIGH);
  const tag = make("tag.js", 60, LOW);
  const image = make("hero.jpg", 100, LOW);
  const rest = lazyRest
    ? []
    : [make("photo-1.jpg", 120, LOW), make("photo-2.jpg", 120, LOW)];
  // A CSS background or a lazy image is unknown until layout, unless preloaded.
  if (hero !== "img" && !preload) image.at = null;
  if (high && (hero !== "css" || preload)) image.level = HIGH;
  const all = [css, app, tag, image, ...rest];

  let now = 0;
  let layout: number | null = null;
  let applied = false;
  while (all.some(r => r.done === null)) {
    if (layout === null && css.done !== null && (defer || app.done !== null)) {
      layout = Math.max(css.done, defer ? 0 : app.done!) + RENDER;
    }
    if (!applied && layout !== null && now >= layout) {
      applied = true;
      image.level = HIGH;
      image.at ??= layout + RTT;
    }
    const waiting = all.filter(r => r.done === null && r.at !== null);
    const ready = waiting.filter(r => r.at! <= now);
    const top = Math.max(...ready.map(r => r.level));
    const sending = ready.filter(r => r.level === top);
    const next = Math.min(
      ...waiting.filter(r => r.at! > now).map(r => r.at!),
      ...(layout !== null && layout > now ? [layout] : []),
      ...sending.map(r => now + (r.left * sending.length) / BANDWIDTH),
    );
    for (const r of sending) {
      r.left -= ((next - now) * BANDWIDTH) / sending.length;
      if (r.left < 1e-6) r.done = next;
    }
    now = next;
  }
  const seconds = (ms: number) => (ms / 1000).toFixed(2);
  return {
    paint: seconds(Math.max(image.done!, layout!)),
    bytes: seconds(image.done!),
    app: seconds(app.done!),
    last: seconds(now),
  };
}

const rows: [string, Options][] = [];
for (const defer of [false, true]) {
  for (const hero of ["css", "img", "lazy"] as const) {
    for (const [hint, extra] of [
      ["none", {}],
      ["preload", { preload: true }],
      ["high", { high: true }],
      ["preload+high", { preload: true, high: true }],
    ] as const) {
      rows.push([
        `${defer ? "defer " : "block "}${hero} ${hint}`,
        { hero, defer, ...extra },
      ]);
    }
  }
}
rows.push([
  "defer img high lazyRest",
  { hero: "img", defer: true, high: true, lazyRest: true },
]);
rows.push([
  "defer img none lazyRest",
  { hero: "img", defer: true, lazyRest: true },
]);

for (const [name, options] of rows) {
  const r = load(options);
  console.log(
    `${name.padEnd(28)} paint ${r.paint}  hero bytes ${r.bytes}  app.js ${r.app}  all ${r.last}`,
  );
}
