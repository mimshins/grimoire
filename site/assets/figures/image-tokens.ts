/**
 * <gr-image-tokens> — how one image becomes patches under a provider's
 * sizing rule. Pick a rule and an image size: the drawing shows the original
 * (dashed), the size the model receives, and the grid laid over it. The readout
 * states the token count and how tall 12px text ends up.
 *
 * The rules match `scripts/experiments/multimodal-models.ts`.
 *
 * Attributes: `rule` (a key of RULES), `image` (a key of IMAGES).
 * Authoring contract for interactive figures: docs/figures.md.
 */
type Sized = {
  width: number;
  height: number;
  /** Side of one grid cell, in pixels of the sized image. */
  cell: number;
  unit: string;
  tokens: number;
  sum: string;
};

const roundHalfEven = (x: number) =>
  x % 1 === 0.5 ? 2 * Math.round(x / 2) : Math.round(x);

function claude(w: number, h: number, edge: number, max: number): Sized {
  const count = (a: number, b: number) => Math.ceil(a / 28) * Math.ceil(b / 28);
  const fits = (a: number, b: number) =>
    Math.ceil(a / 28) * 28 <= edge &&
    Math.ceil(b / 28) * 28 <= edge &&
    count(a, b) <= max;
  if (!fits(w, h)) {
    const long = Math.max(w, h);
    const ratio = long / Math.min(w, h);
    const short = (side: number) => Math.max(roundHalfEven(side / ratio), 1);
    let lo = 1;
    let hi = long;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (fits(mid, short(mid))) lo = mid;
      else hi = mid;
    }
    [w, h] = w >= h ? [lo, short(lo)] : [short(lo), lo];
  }
  const tokens = count(w, h);
  return {
    width: w,
    height: h,
    cell: 28,
    unit: "patches of 28px",
    tokens,
    sum: `${Math.ceil(w / 28)} × ${Math.ceil(h / 28)} patches`,
  };
}

function openaiPatch(w: number, h: number): Sized {
  const budget = 2500;
  if (Math.ceil(w / 32) * Math.ceil(h / 32) > budget) {
    const s = Math.sqrt((32 * 32 * budget) / (w * h));
    const x = (w * s) / 32;
    const y = (h * s) / 32;
    const k = s * Math.min(Math.floor(x) / x, Math.floor(y) / y);
    w = Math.floor(w * k);
    h = Math.floor(h * k);
  }
  const across = Math.ceil(w / 32);
  const down = Math.ceil(h / 32);
  return {
    width: w,
    height: h,
    cell: 32,
    unit: "patches of 32px",
    tokens: Math.ceil((across * down * 6) / 5),
    sum: `${across} × ${down} patches, times 1.2`,
  };
}

const RULES: Record<
  string,
  { label: string; size: (w: number, h: number) => Sized }
> = {
  "claude-standard": {
    label: "Claude, standard tier",
    size: (w, h) => claude(w, h, 1568, 1568),
  },
  "claude-high": {
    label: "Claude, high-resolution tier",
    size: (w, h) => claude(w, h, 2576, 4784),
  },
  "openai-patch": { label: "gpt-6-astra, high detail", size: openaiPatch },
};

const IMAGES: Record<string, { label: string; size: [number, number] }> = {
  screenshot: { label: "Screenshot 1920×1080", size: [1920, 1080] },
  uhd: { label: "4K screen 3840×2160", size: [3840, 2160] },
  phone: { label: "Phone screen 1080×2340", size: [1080, 2340] },
  page: { label: "Scanned page 1075×1520", size: [1075, 1520] },
  crop: { label: "Cropped dialog 800×300", size: [800, 300] },
  icon: { label: "Small image 200×200", size: [200, 200] },
};

const BOX = 300;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.25rem; flex: 1 1 14rem; min-width: 0; }
  select { width: 100%; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stage { display: grid; grid-template-columns: minmax(0, 19rem) minmax(0, 1fr); gap: 1.5rem; align-items: center; }
  svg { display: block; width: 100%; height: auto; shape-rendering: crispEdges; }
  .original { fill: none; stroke: var(--muted); stroke-width: 1; stroke-dasharray: 4 3; }
  .sent { fill: var(--surface-2); stroke: var(--accent); stroke-width: 1.5; }
  .grid { fill: none; stroke: var(--muted); stroke-width: 0.5; shape-rendering: geometricPrecision; }
  .readout { margin: 0; min-height: 13.5em; color: var(--text); font-variant-numeric: tabular-nums; }
  @media (max-width: 34rem) {
    .stage { grid-template-columns: minmax(0, 1fr); }
    svg { max-width: 19rem; margin-inline: auto; }
    .readout { min-height: 7.5em; }
  }
  @media print { .controls { display: none; } }
`);

const options = (table: Record<string, { label: string }>) =>
  Object.entries(table)
    .map(([key, item]) => `<option value="${key}">${item.label}</option>`)
    .join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>Sizing rule <select name="rule">${options(RULES)}</select></label>
    <label>Image <select name="image">${options(IMAGES)}</select></label>
  </div>
  <div class="stage">
    <svg viewBox="-1 -1 ${BOX + 2} ${BOX + 2}" role="img"></svg>
    <p class="readout" role="status"></p>
  </div>`;

class ImageTokens extends HTMLElement {
  declare svg: SVGSVGElement;
  declare readout: HTMLElement;
  declare rule: HTMLSelectElement;
  declare image: HTMLSelectElement;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.svg = root.querySelector("svg")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.rule = root.querySelector<HTMLSelectElement>('[name="rule"]')!;
    this.image = root.querySelector<HTMLSelectElement>('[name="image"]')!;
    const rule = this.getAttribute("rule") ?? "";
    const image = this.getAttribute("image") ?? "";
    this.rule.value = Object.hasOwn(RULES, rule) ? rule : "claude-standard";
    this.image.value = Object.hasOwn(IMAGES, image) ? image : "screenshot";
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const [w, h] = IMAGES[this.image.value].size;
    const sized = RULES[this.rule.value].size(w, h);
    // The original fills the box, so a downscaled image is visibly smaller.
    const scale = BOX / Math.max(w, h);
    const px = (n: number) => Number((n * scale).toFixed(2));
    const across = Math.ceil(sized.width / sized.cell);
    const down = Math.ceil(sized.height / sized.cell);
    const gridW = px(across * sized.cell);
    const gridH = px(down * sized.cell);
    // Patches can reach past the original, so fit the larger of the two.
    const fit = Math.min(1, BOX / Math.max(gridW, gridH));
    let lines = "";
    for (let i = 0; i <= across; i++)
      lines += `M${px(i * sized.cell)} 0V${gridH}`;
    for (let i = 0; i <= down; i++)
      lines += `M0 ${px(i * sized.cell)}H${gridW}`;
    this.svg.innerHTML = `<g transform="scale(${fit.toFixed(4)})"><rect class="sent" width="${px(sized.width)}" height="${px(sized.height)}"/><path class="grid" d="${lines}"/><rect class="original" width="${px(w)}" height="${px(h)}"/></g>`;
    this.svg.setAttribute(
      "aria-label",
      `An image of ${w} by ${h} pixels covered by ${across} by ${down} ${sized.unit}.`,
    );

    const text = (12 * sized.width) / w;
    const resized = sized.width !== w || sized.height !== h;
    this.readout.textContent = `${
      resized
        ? `The image is scaled down from ${w}×${h} to ${sized.width}×${sized.height}.`
        : `The image keeps its size of ${w}×${h}.`
    } It costs ${sized.sum}, which is ${sized.tokens.toLocaleString("en-US")} tokens. Text that was 12px tall is now ${text.toFixed(1)}px tall.`;
  }
}

customElements.define("gr-image-tokens", ImageTokens);
