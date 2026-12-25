/**
 * <gr-shift-score> — a toy phone page on which a banner, an image, and a web
 * font arrive late. The reader reserves room or not, steps through the
 * arrivals, and sees the layout shift score formula applied to each one.
 * The geometry is a toy (full-width blocks, vertical moves only); the formula
 * and the thresholds are the real ones.
 *
 * Authoring contract for interactive figures: docs/figures.md. The page is one
 * SVG with a fixed viewBox, and the score table always has all its rows.
 */
const WIDTH = 360;
const HEIGHT = 640;
const ARRIVALS = ["banner", "image", "font"] as const;
const NAMES = ["Banner", "Image", "Web font"];

type Fixes = Record<(typeof ARRIVALS)[number], boolean>;
type Block = { id: string; label: string; top: number; height: number };
type Score = {
  impact: number;
  distance: number;
  score: number;
  /** Top and bottom of the impact region, when something moved. */
  region?: [number, number];
};

/** The page after `step` arrivals. A block with no label is reserved room. */
function layout(step: number, fixes: Fixes): Block[] {
  const [banner, image, font] = ARRIVALS.map((_, i) => step > i);
  const parts: [string, string, number][] = [
    ["header", "Header", 56],
    ["banner", banner ? "Banner" : "", banner || fixes.banner ? 80 : 0],
    [
      "title",
      font ? "Headline, web font" : "Headline, fallback",
      font && !fixes.font ? 96 : 64,
    ],
    ["image", image ? "Image" : "", image || fixes.image ? 200 : 0],
    ["text", "Text", 160],
    ["button", "Buy", 56],
    ["more", "More text", 400],
  ];
  let top = 0;
  return parts.map(([id, label, height]) => {
    const block = { id, label, top, height };
    top += height;
    return block;
  });
}

/** Blocks that were on screen in both frames and start somewhere else now. */
function movedBlocks(before: Block[], after: Block[]) {
  return after.flatMap((block, i) => {
    const old = before[i];
    const stayed = old.top === block.top;
    const unseen = !old.label || Math.min(old.top, block.top) >= HEIGHT;
    return stayed || unseen ? [] : [{ old, block }];
  });
}

function scoreOf(before: Block[], after: Block[]): Score {
  const moved = movedBlocks(before, after);
  if (moved.length === 0) return { impact: 0, distance: 0, score: 0 };
  // Blocks are full width and stacked, so their union is one vertical span.
  const tops = moved.flatMap(m => [m.old.top, m.block.top]);
  const ends = moved.flatMap(m => [
    m.old.top + m.old.height,
    m.block.top + m.block.height,
  ]);
  const region: [number, number] = [
    Math.min(...tops),
    Math.min(HEIGHT, Math.max(...ends)),
  ];
  const impact = (region[1] - region[0]) / HEIGHT;
  const distance =
    Math.max(...moved.map(m => Math.abs(m.block.top - m.old.top))) /
    Math.max(WIDTH, HEIGHT);
  return { impact, distance, score: impact * distance, region };
}

const verdict = (cls: number) =>
  cls <= 0.1 ? "good" : cls <= 0.25 ? "needs improvement" : "poor";

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); margin: 0; }
  .stage { display: grid; grid-template-columns: minmax(0, 15rem) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
  svg { display: block; width: 100%; height: auto; }
  .screen { fill: var(--surface); stroke: var(--border-strong); stroke-width: 2; }
  .block { fill: var(--surface-2); stroke: var(--border-strong); stroke-width: 2; }
  .room { fill: none; stroke: var(--border-strong); stroke-width: 2; stroke-dasharray: 3 5; }
  .moved { stroke: var(--text); stroke-width: 4; }
  .old { stroke: var(--series-2); stroke-width: 4; stroke-dasharray: 10 6; }
  .region { fill: none; stroke: var(--series-2); stroke-width: 6; }
  text { fill: var(--text); font: 22px var(--font-mono); }
  .quiet { fill: var(--muted); }
  .readout { margin: 0 0 0.9rem; min-height: 7.5em; color: var(--text); }
  ol { list-style: none; margin: 0 0 0.9rem; padding: 0; font-variant-numeric: tabular-nums; }
  li { min-height: 3em; border-bottom: 1px solid var(--border); padding: 0.3rem 0; }
  li.current { color: var(--text); font-weight: 600; }
  .total { margin: 0; min-height: 3em; color: var(--text); font-weight: 600; }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } svg { max-width: 14rem; margin-inline: auto; } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="next">next arrival</button>
    <button type="button" data-action="restart">restart</button>
    <label><input type="checkbox" name="banner"> reserve banner room</label>
    <label><input type="checkbox" name="image"> reserve image room</label>
    <label><input type="checkbox" name="font"> match fallback font</label>
  </div>
  <div class="stage">
    <svg viewBox="-2 -2 384 644" role="img"></svg>
    <div>
      <p class="readout" role="status"></p>
      <ol aria-label="Layout shift score of each arrival"></ol>
      <p class="total"></p>
    </div>
  </div>`;

class ShiftScore extends HTMLElement {
  declare fixes: Fixes;
  /** How many of the three late arrivals are on the page. */
  declare step: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.fixes = { banner: false, image: false, font: false };
    this.step = 0;
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.step = button.dataset.action === "next" ? this.step + 1 : 0;
      this.render();
    });
    root.addEventListener("change", event => {
      const box = event.target as HTMLInputElement;
      this.fixes[box.name as keyof Fixes] = box.checked;
      this.render();
    });
  }

  render() {
    const root = this.shadowRoot!;
    const frames = [0, 1, 2, 3].map(step => layout(step, this.fixes));
    const scores = [1, 2, 3].map(step =>
      scoreOf(frames[step - 1], frames[step]),
    );
    const now = frames[this.step];
    const shift = this.step > 0 ? scores[this.step - 1] : undefined;
    const moved = this.step > 0 ? movedBlocks(frames[this.step - 1], now) : [];

    const blocks = now
      .filter(block => block.height > 0 && block.top < HEIGHT)
      .map(block => {
        const height = Math.min(block.height, HEIGHT - block.top);
        const isMoved = moved.some(m => m.block.id === block.id);
        const kind = block.label ? `block${isMoved ? " moved" : ""}` : "room";
        // A sliver at the bottom edge has no room for its label.
        const text =
          height < 44
            ? ""
            : `<text class="${block.label ? "" : "quiet"}" x="18" y="${block.top + 34}">${block.label || "reserved"}${isMoved ? " ↓" : ""}</text>`;
        return `<rect class="${kind}" x="6" y="${block.top + 3}" width="348" height="${height - 6}"/>${text}`;
      })
      .join("");
    const olds = moved
      .map(({ old }) => `<path class="old" d="M250 ${old.top + 3}H354"/>`)
      .join("");
    const region = shift?.region
      ? `<path class="region" d="M372 ${shift.region[0]}V${shift.region[1]}"/>`
      : "";
    const svg = root.querySelector("svg")!;
    svg.innerHTML = `<rect class="screen" width="${WIDTH}" height="${HEIGHT}"/>${blocks}${olds}${region}`;
    svg.setAttribute(
      "aria-label",
      `Toy phone page after ${this.step} of 3 late arrivals. ${moved.length} blocks moved in the last one.`,
    );

    let message =
      "The page shows a header, a headline in a fallback font, and text. Press next arrival.";
    if (shift) {
      message = shift.score
        ? `${NAMES[this.step - 1]} arrived and moved content: impact ${Number(shift.impact.toFixed(4))} × distance ${Number(shift.distance.toFixed(4))} = ${shift.score.toFixed(3)}.`
        : `${NAMES[this.step - 1]} arrived and no visible block changed its start position, so it scores 0.`;
    }
    root.querySelector(".readout")!.textContent = message;

    root.querySelector("ol")!.innerHTML = NAMES.map((name, i) => {
      const value = i < this.step ? scores[i].score.toFixed(3) : "not yet";
      return `<li class="${i === this.step - 1 ? "current" : ""}">${i + 1}. ${name}: ${value}</li>`;
    }).join("");
    const total = scores
      .slice(0, this.step)
      .reduce((sum, s) => sum + s.score, 0);
    root.querySelector(".total")!.textContent =
      `Sum so far: ${total.toFixed(3)} (${verdict(total)})`;
    root
      .querySelector('[data-action="next"]')!
      .setAttribute("aria-disabled", String(this.step === 3));
    root
      .querySelector('[data-action="restart"]')!
      .setAttribute("aria-disabled", String(this.step === 0));
  }
}

customElements.define("gr-shift-score", ShiftScore);
