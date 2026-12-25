/**
 * <gr-load-waterfall> — six resources on one connection with limited bandwidth.
 * The reader changes how the main image is discovered and which hints it
 * carries, and sees when each file arrives. A toy model: the server always sends
 * the highest priority that has arrived, and equal priorities share the link.
 * `scripts/experiments/loading-priorities.ts` runs the same model: keep them
 * equal. Position and text carry the meaning; a half-height bar is a shared one.
 *
 * Attributes: `hero` (`img`, `css`, `lazy`), `script` (`blocking`, `defer`).
 * Authoring contract for interactive figures: docs/figures.md.
 */
const RTT = 200; // ms
const BANDWIDTH = 0.2; // KB per ms, about 1.6 Mbit/s
const RENDER = 300; // ms of parsing and script work before the first layout
const SCALE = 3500; // ms across a full track
const LOW = 0;
const HIGH = 1;
const HIGHEST = 2;
const LEVELS = ["Low", "High", "Highest"];
const HEROES = {
  img: "<img> in the HTML",
  css: "CSS background",
  lazy: '<img loading="lazy">',
};

type Options = {
  hero: keyof typeof HEROES;
  defer: boolean;
  preload: boolean;
  high: boolean;
  lazyRest: boolean;
};

type Resource = {
  name: string;
  size: number;
  left: number;
  level: number;
  first: number;
  /** When the request reaches the server, or null while undiscovered. */
  at: number | null;
  done: number | null;
  sent: { from: number; to: number; shared: boolean }[];
};

function load({ hero, defer, preload, high, lazyRest }: Options) {
  const make = (name: string, size: number, level: number): Resource => ({
    name,
    size,
    left: size,
    level,
    first: level,
    at: RTT,
    done: null,
    sent: [],
  });
  const css = make("app.css", 30, HIGHEST);
  const app = make("app.js", 160, defer ? LOW : HIGH);
  const tag = make("tag.js", 60, LOW);
  const image = make("hero.jpg", 100, LOW);
  const rest = [make("photo-1.jpg", 120, LOW), make("photo-2.jpg", 120, LOW)];
  // A CSS background or a lazy image is unknown until layout, unless preloaded.
  if (hero !== "img" && !preload) image.at = null;
  if (high && (hero !== "css" || preload)) image.level = image.first = HIGH;
  const all = [css, app, tag, image, ...(lazyRest ? [] : rest)];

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
      const shared = sending.length > 1;
      const last = r.sent.at(-1);
      if (last && last.to === now && last.shared === shared) last.to = next;
      else r.sent.push({ from: now, to: next, shared });
    }
    now = next;
  }
  return {
    rows: [css, app, tag, image, ...rest],
    app: app.done!,
    bytes: image.done!,
    layout: layout!,
    paint: Math.max(image.done!, layout!),
  };
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const percent = (ms: number) => `${((ms / SCALE) * 100).toFixed(2)}%`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  label.off { color: var(--muted); cursor: not-allowed; }
  select { max-width: 100%; }
  input { accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.75rem; min-height: 7.5em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.6rem; font-variant-numeric: tabular-nums; }
  li p { margin: 0 0 0.2rem; min-height: 1.5em; display: flex; flex-wrap: wrap; align-content: start; column-gap: 0.6rem; }
  li b { color: var(--text); font-weight: 600; }
  .track { position: relative; height: 14px; background: var(--well); }
  .track span { position: absolute; top: 0; height: 100%; }
  .wait { border-top: 1px dashed var(--chart-axis); top: 50% !important; height: 0 !important; }
  .sent { background: var(--series-1); }
  .sent.shared { top: 25% !important; height: 50% !important; }
  li.hero .sent { background: var(--series-2); }
  .layout { border-left: 2px dotted var(--text); }
  .axis { display: flex; justify-content: space-between; margin-top: 0.4rem; }
  @media (min-width: 34rem) { .readout { min-height: 4.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls">
    <label><input type="checkbox" name="defer"> defer app.js</label>
    <label><input type="checkbox" name="preload"> preload hero</label>
    <label><input type="checkbox" name="high"> fetchpriority="high"</label>
    <label><input type="checkbox" name="lazyRest"> lazy-load photos</label>
    <label>Hero is <select name="hero"></select></label>
  </div>
  <p class="readout" role="status"></p>
  <ul></ul>
  <div class="axis" aria-hidden="true"><span>0 s</span><span>${seconds(SCALE / 2)}</span><span>${seconds(SCALE)}</span></div>`;

class LoadWaterfall extends HTMLElement {
  declare options: Options;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const hero = this.getAttribute("hero") ?? "";
    this.options = {
      hero: Object.hasOwn(HEROES, hero) ? (hero as Options["hero"]) : "img",
      defer: this.getAttribute("script") !== "blocking",
      preload: false,
      high: false,
      lazyRest: false,
    };
    const select = root.querySelector("select")!;
    for (const [value, text] of Object.entries(HEROES)) {
      select.add(new Option(text, value));
    }
    select.value = this.options.hero;
    root.querySelector<HTMLInputElement>('[name="defer"]')!.checked =
      this.options.defer;

    root.addEventListener("click", event => {
      if ((event.target as Element).getAttribute("aria-disabled") === "true") {
        event.preventDefault();
      }
    });
    root.addEventListener("change", event => {
      const input = event.target as HTMLInputElement;
      this.options = {
        ...this.options,
        [input.name]: input.name === "hero" ? input.value : input.checked,
      };
      this.render();
    });
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const options = this.options;
    const result = load(options);
    const plain = load({
      ...options,
      preload: false,
      high: false,
      lazyRest: false,
    });
    const idle = options.hero === "css" && !options.preload;
    const high = root.querySelector<HTMLInputElement>('[name="high"]')!;
    high.setAttribute("aria-disabled", String(idle));
    high.parentElement!.classList.toggle("off", idle);

    root.querySelector(".readout")!.textContent =
      `The hero paints at ${seconds(result.paint)}, and app.js arrives at ${seconds(result.app)}. ` +
      `The dotted line is the first layout, at ${seconds(result.layout)}. ` +
      (idle
        ? "A CSS background has no element for fetchpriority, so preload it first."
        : `With no preload, priority, or lazy photos, the hero paints at ${seconds(plain.paint)}.`);

    root.querySelector("ul")!.innerHTML = result.rows
      .map(r => {
        const isHero = r.name === "hero.jpg";
        const priority =
          r.level === r.first
            ? LEVELS[r.level]
            : `${LEVELS[r.first]} → ${LEVELS[r.level]}`;
        const status =
          r.done === null
            ? "<span>not loaded</span>"
            : `<span>${priority}</span><span>at ${seconds(r.done)}</span>`;
        const discovered = r.at === null ? 0 : r.at - RTT;
        const bars =
          r.done === null
            ? ""
            : `<span class="wait" style="left:${percent(discovered)};width:${percent(r.sent[0]!.from - discovered)}"></span>` +
              r.sent
                .map(
                  s =>
                    `<span class="sent${s.shared ? " shared" : ""}" style="left:${percent(s.from)};width:${percent(s.to - s.from)}"></span>`,
                )
                .join("");
        return `<li class="${isHero ? "hero" : ""}"><p><b>${r.name}</b><span>${r.size} KB</span>${status}</p><div class="track" aria-hidden="true">${bars}<span class="layout" style="left:${percent(result.layout)}"></span></div></li>`;
      })
      .join("");
  }
}

customElements.define("gr-load-waterfall", LoadWaterfall);
