/**
 * <gr-lora-rank> — one 4,096 × 4,096 layer and the two LoRA matrices beside it.
 * The reader picks a rank and watches the trainable numbers grow, past the size
 * of the layer itself at high ranks. Shapes are drawn to scale (with a minimum
 * of one unit) and every count is also text.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; the drawing has one aspect ratio and the readout reserves
 * its tallest message, so the figure never shifts.
 */
const SIZE = 4096;
const FULL = SIZE * SIZE;
const RANKS = [1, 16, 64, 512, 2048, 4096];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); font-variant-numeric: tabular-nums; }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 0; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); text-decoration: underline; text-underline-offset: 0.25em; font-weight: 700; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  svg { display: block; width: 100%; max-width: 34rem; height: auto; margin-inline: auto; shape-rendering: crispEdges; }
  svg text { fill: var(--text); font: 11px var(--font-mono); text-anchor: middle; }
  .frozen { fill: none; stroke: var(--border-strong); stroke-width: 1; stroke-dasharray: 4 3; }
  .trained { fill: var(--series-1); }
  dl { display: grid; grid-template-columns: max-content minmax(0, 1fr) 6.5rem; gap: 0.35rem 0.6rem; align-items: center; margin: 1rem 0 0; }
  dt, dd { margin: 0; }
  .bar { height: 0.7rem; border: 1px solid var(--border); }
  .bar i { display: block; height: 100%; background: var(--series-1); }
  .count { text-align: right; color: var(--text); }
  @media (max-width: 34rem) { .readout { min-height: 9em; } dl { grid-template-columns: max-content minmax(0, 1fr) 5.8rem; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="LoRA rank">
    <span>rank</span>
    ${RANKS.map(r => `<button type="button" data-rank="${r}">${r}</button>`).join("")}
  </div>
  <p class="readout" role="status"></p>
  <svg viewBox="0 0 340 132" aria-hidden="true">
    <rect class="frozen" x="0.5" y="14.5" width="100" height="100"/>
    <text x="50" y="68">W frozen</text>
    <text x="50" y="128">4096 × 4096</text>
    <text x="115" y="68">+</text>
    <rect class="trained" data-part="b" x="130" y="14" height="100"/>
    <text data-part="b-label" y="10">B</text>
    <rect class="trained" data-part="a" y="14" width="100"/>
    <text data-part="a-label" y="10">A</text>
    <text data-part="shape" y="128"></text>
  </svg>
  <dl>
    <dt>full layer</dt><dd class="bar"><i style="width:50%"></i></dd><dd class="count">${FULL.toLocaleString("en-US")}</dd>
    <dt>B and A</dt><dd class="bar"><i data-part="lora"></i></dd><dd class="count" data-part="count"></dd>
  </dl>`;

class LoraRank extends HTMLElement {
  declare rank: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const asked = Number(this.getAttribute("rank"));
    this.rank = RANKS.includes(asked) ? asked : 16;
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      this.rank = Number(button.dataset.rank);
      this.render();
    });
    this.render();
  }

  node(name: string) {
    return this.shadowRoot!.querySelector<HTMLElement>(
      `[data-part="${name}"]`,
    )!;
  }

  render() {
    for (const button of this.shadowRoot!.querySelectorAll("button")) {
      button.setAttribute(
        "aria-pressed",
        String(Number(button.dataset.rank) === this.rank),
      );
    }
    const thin = Math.max(1, (this.rank / SIZE) * 100);
    const aX = 130 + thin + 8;
    this.node("b").setAttribute("width", String(thin));
    this.node("b-label").setAttribute("x", String(130 + thin / 2));
    this.node("a").setAttribute("x", String(aX));
    this.node("a").setAttribute("height", String(thin));
    this.node("a-label").setAttribute("x", String(aX + 50));
    const shape = this.node("shape");
    shape.setAttribute("x", "230");
    shape.textContent = `B 4096 × ${this.rank}, A ${this.rank} × 4096`;

    const trained = 2 * SIZE * this.rank;
    const share = trained / FULL;
    this.node("lora").style.width = `${share * 50}%`;
    this.node("count").textContent = trained.toLocaleString("en-US");
    const percent = `${Number((share * 100).toFixed(2))}%`;
    const verdict =
      share < 1
        ? "so there is less to train than in full tuning."
        : share === 1
          ? "so nothing is saved at this rank."
          : "so LoRA now trains more numbers than full tuning would.";
    this.shadowRoot!.querySelector(".readout")!.textContent =
      `Rank ${this.rank} trains ${trained.toLocaleString("en-US")} numbers, ${percent} of the layer, ${verdict}`;
  }
}

customElements.define("gr-lora-rank", LoraRank);
