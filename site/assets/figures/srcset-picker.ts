/**
 * <gr-srcset-picker> — how a browser chooses a `srcset` candidate. The reader
 * sets the real slot width, the screen density, and what `sizes` claims. The
 * choice follows the HTML Standard's rule (first density at or above the
 * screen's, else the densest), without its optional reuse of a cached denser
 * file, and never looks at the slot, only at `sizes`. File sizes are a toy
 * model. Authoring contract: docs/figures.md.
 */
const WIDTHS = [400, 800, 1200, 1600, 2400, 4000];
/** CSS px, the window that the `vw` options are measured against. */
const VIEWPORT = 1200;
const DENSITIES = [1, 1.5, 2, 3];
const SIZES: Record<string, { label: string; width?: number }> = {
  full: { label: "100vw (same as no sizes)", width: VIEWPORT },
  half: { label: "50vw", width: VIEWPORT / 2 },
  small: { label: "200px", width: 200 },
  slot: { label: "the slot (like auto)" },
};

/** A 4:3 file at 0.2 bytes per pixel. */
const fileBytes = (w: number) => w * w * 0.15;
const kb = (bytes: number) => `${Math.round(bytes / 1000)} kB`;
const pick = (size: number, dpr: number) =>
  WIDTHS.find(w => w / size >= dpr) ?? WIDTHS.at(-1)!;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  input { accent-color: var(--accent); width: 8rem; }
  output { display: inline-block; min-width: 6ch; color: var(--text); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 4.5em; color: var(--text); }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.2rem 0.25rem; text-align: right; border-bottom: 1px solid var(--border); white-space: nowrap; }
  th { color: var(--muted); font-weight: 500; }
  th:last-child, td:last-child { text-align: left; padding-left: 0.75rem; width: 34%; }
  tr.chosen td { color: var(--text); font-weight: 700; background: var(--surface-2); }
  @media (max-width: 34rem) { .readout { min-height: 7.5em; } th:last-child, td:last-child { padding-left: 0.4rem; } }
  @media print { .controls { display: none; } }
`);

const options = (entries: [string, string][]) =>
  entries
    .map(([value, text]) => `<option value="${value}">${text}</option>`)
    .join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>slot <input type="range" name="slot" min="100" max="800" step="20" value="400"> <output></output></label>
    <label>screen <select name="dpr">${options(DENSITIES.map(d => [String(d), `${d}x`]))}</select></label>
    <label>sizes <select name="sizes">${options(Object.entries(SIZES).map(([key, s]) => [key, s.label]))}</select></label>
  </div>
  <p class="readout" role="status"></p>
  <table>
    <thead><tr><th scope="col">file</th><th scope="col">density</th><th scope="col">bytes</th><th scope="col">verdict</th></tr></thead>
    <tbody>${WIDTHS.map(w => `<tr><td>${w}w</td><td></td><td>${kb(fileBytes(w))}</td><td></td></tr>`).join("")}</tbody>
  </table>`;

class SrcsetPicker extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;

    const slot = root.querySelector<HTMLInputElement>('[name="slot"]')!;
    const dpr = root.querySelector<HTMLSelectElement>('[name="dpr"]')!;
    const sizes = root.querySelector<HTMLSelectElement>('[name="sizes"]')!;

    const asked = Math.round(Number(this.getAttribute("slot")));
    if (asked >= 100 && asked <= 800) slot.value = String(asked);
    const density = Number(this.getAttribute("dpr"));
    dpr.value = String(DENSITIES.includes(density) ? density : 2);
    const claim = this.getAttribute("sizes") ?? "";
    sizes.value = Object.hasOwn(SIZES, claim) ? claim : "full";

    const output = root.querySelector("output")!;
    const readout = root.querySelector<HTMLElement>(".readout")!;
    const rows = [...root.querySelectorAll<HTMLTableRowElement>("tbody tr")];

    const render = () => {
      const box = Number(slot.value);
      const screen = Number(dpr.value);
      const size = SIZES[sizes.value].width ?? box;
      const chosen = pick(size, screen);
      const honest = pick(box, screen);
      const needed = box * screen;
      output.textContent = `${box}px`;
      slot.setAttribute("aria-valuetext", `${box} CSS pixels`);

      rows.forEach((row, i) => {
        const w = WIDTHS[i];
        row.cells[1].textContent = (w / size).toFixed(2);
        row.cells[3].textContent =
          w === chosen ? "chosen" : w === honest ? "fits slot" : "";
        row.className = w === chosen ? "chosen" : "";
      });

      const extra = fileBytes(chosen) - fileBytes(honest);
      const verdict =
        chosen < needed && chosen < honest
          ? `That is too few pixels, so the image looks soft.`
          : extra > 0
            ? `That wastes ${kb(extra)} against the ${honest}w file.`
            : chosen < needed
              ? `No file is large enough, so the largest one is stretched.`
              : `Nothing is wasted: a truthful sizes picks the same file.`;
      readout.textContent = `sizes says ${size}px, so the ${screen}x screen takes ${chosen}w. The ${box}px slot needs ${needed} pixels across. ${verdict}`;
    };

    root.addEventListener("input", render);
    render();
  }
}

customElements.define("gr-srcset-picker", SrcsetPicker);
