/**
 * <gr-card-slots> — one card in the wide and the narrow slot of a resizable
 * page. The page is a real <iframe>, so `@media` and `@container` are evaluated
 * by the browser itself: a media query sees the frame's width, and a container
 * query sees the slot's. The frame is drawn scaled to fit, which changes no
 * result, and the readout reads each card's layout back from the frame.
 */
const MIN = 320;
const MAX = 720;
const HEIGHT = 384;

// Both queries ask the same question, "400px or wider?", of different boxes.
const page = (query: string) => `
  * { box-sizing: border-box; margin: 0; }
  body { padding: 12px; display: grid; gap: 12px; overflow: hidden; background: var(--surface); }
  @media (width >= 560px) { body { grid-template-columns: minmax(0, 1fr) 200px; align-items: start; } }
  .slot { container-type: inline-size; border: 2px dashed var(--border-strong); padding: 8px; }
  .card { display: flex; flex-direction: column; gap: 10px; padding: 10px; border: 2px solid var(--text); overflow: hidden; }
  .picture { flex: none; height: 60px; border: 6px double var(--accent); }
  .text { flex: 1; min-width: 0; display: grid; gap: 8px; align-content: start; }
  .text i { height: 12px; background: var(--text-2); }
  .text i:first-child { height: 18px; width: 70%; background: var(--text); }
  ${query} (width >= 400px) {
    .card { flex-direction: row; }
    .picture { width: 160px; height: 120px; }
  }`;

const BODY = ["Main", "Side"]
  .map(
    () =>
      `<div class="slot"><div class="card"><div class="picture"></div><div class="text"><i></i><i></i><i></i></div></div></div>`,
  )
  .join("");

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button[aria-pressed="true"] { border: 2px solid var(--accent); padding: calc(0.35rem - 1px) calc(0.7rem - 1px); text-decoration: underline; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: flex; gap: 0.5rem; align-items: center; flex: 1 1 14rem; }
  label span { flex: none; min-width: 11ch; font-variant-numeric: tabular-nums; }
  input { flex: 1; min-width: 0; accent-color: var(--accent); }
  .readout { margin: 0 0 0.9rem; min-height: 9em; color: var(--text); }
  @media (min-width: 40rem) { .readout { min-height: 4.5em; } }
  .stage { position: relative; max-width: ${MAX}px; aspect-ratio: ${MAX} / ${HEIGHT}; overflow: hidden; }
  iframe { position: absolute; top: 0; left: 0; height: ${HEIGHT}px; border: 0; outline: 1px solid var(--border-strong); outline-offset: -1px; transform-origin: 0 0; }
  /* The printed page does not rerun scale(), so use a fixed one that fits A4 and Letter. */
  @media print { .controls { display: none; } iframe { transform: scale(0.75) !important; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-query="@media" aria-pressed="true">card asks the frame</button>
    <button type="button" data-query="@container" aria-pressed="false">card asks its slot</button>
    <label><span></span><input type="range" min="${MIN}" max="${MAX}" step="20" aria-label="Frame width in pixels"></label>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage"><iframe title="A page with the same card in a main slot and a side slot" tabindex="-1" scrolling="no"></iframe></div>`;

const TOKENS = [
  "--surface",
  "--border-strong",
  "--text",
  "--text-2",
  "--accent",
];

class CardSlots extends HTMLElement {
  declare input: HTMLInputElement;
  declare frame: HTMLIFrameElement;
  declare stage: HTMLElement;
  declare label: HTMLElement;
  declare readout: HTMLElement;
  declare query: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.input = root.querySelector("input")!;
    this.frame = root.querySelector("iframe")!;
    this.stage = root.querySelector<HTMLElement>(".stage")!;
    this.label = root.querySelector<HTMLElement>("label span")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.query = "@media";
    const asked = Number(this.getAttribute("width")) || MAX;
    this.input.value = String(Math.min(MAX, Math.max(MIN, asked)));

    this.frame.addEventListener("load", () => this.render());
    this.frame.srcdoc = `<!doctype html><style></style><body>${BODY}`;
    this.input.addEventListener("input", () => this.render());
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      this.query = button.dataset.query!;
      for (const other of root.querySelectorAll("button")) {
        other.setAttribute("aria-pressed", String(other === button));
      }
      this.render();
    });
    new ResizeObserver(() => this.scale()).observe(this.stage);
    // The frame is a separate document, so it needs the theme's colors copied.
    const repaint = () => this.render();
    new MutationObserver(repaint).observe(document.documentElement, {
      attributes: true,
    });
    matchMedia("(prefers-color-scheme: dark)").addEventListener(
      "change",
      repaint,
    );
  }

  scale() {
    this.frame.style.transform = `scale(${this.stage.clientWidth / MAX})`;
  }

  render() {
    const doc = this.frame.contentDocument;
    const sheet = doc?.querySelector("style");
    if (!doc || !sheet) return;
    const computed = getComputedStyle(this);
    const colors = TOKENS.map(
      name => `${name}: ${computed.getPropertyValue(name)};`,
    ).join("");
    // The tokens are light-dark() pairs, so the frame needs the scheme too.
    sheet.textContent = `:root { color-scheme: ${computed.colorScheme}; ${colors} }${page(this.query)}`;
    const width = Number(this.input.value);
    this.frame.style.width = `${width}px`;
    this.scale();
    this.label.textContent = `frame ${width}px`;

    const slots = [...doc.querySelectorAll(".slot")].map((slot, i) => {
      const card = slot.querySelector<HTMLElement>(".card")!;
      const row =
        doc.defaultView!.getComputedStyle(card).flexDirection === "row";
      const text = card.querySelector(".text")!.getBoundingClientRect().width;
      const state = !row
        ? "stacked"
        : text < 1
          ? "a row, with no room left for text"
          : text < 120
            ? `a row, with only ${Math.round(text)}px left for text`
            : "a row";
      // A container query measures the content box, so report that, not the border box.
      const room =
        slot.clientWidth -
        2 * parseFloat(doc.defaultView!.getComputedStyle(slot).paddingLeft);
      return `${i ? "side" : "main"} slot (${room}px inside) is ${state}`;
    });
    const asks =
      this.query === "@media"
        ? `Media query: both cards see ${width}px.`
        : "Container query: each card sees its own slot.";
    this.readout.textContent = `${asks} The ${slots.join(". The ")}.`;
  }
}

customElements.define("gr-card-slots", CardSlots);
