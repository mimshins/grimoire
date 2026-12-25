/**
 * <gr-contrast-steps> — the WCAG 2 contrast ratio worked in the open. The reader
 * picks two colors, a text size, and a weight. Every step of the formula is
 * shown, then the verdict for levels AA and AAA.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const EXAMPLES = [
  ["gray #777777 on white", "#777777", "#ffffff"],
  ["gray #767676 on white", "#767676", "#ffffff"],
  ["gray #767676 on black", "#767676", "#000000"],
  ["white on green #2e8b57", "#ffffff", "#2e8b57"],
  ["black on green #2e8b57", "#000000", "#2e8b57"],
];
const SIZES = ["14", "16", "18", "19", "24", "32"];
const CHANNELS = ["red", "green", "blue"];

/** One 8-bit sRGB channel as linear light, by the WCAG 2.2 definition. */
function linear(byte: number) {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function measure(hex: string) {
  const bytes = [1, 3, 5].map(at => Number.parseInt(hex.slice(at, at + 2), 16));
  const parts = bytes.map(linear);
  const luminance = 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2];
  return { bytes, parts, luminance };
}

/** Cut, never rounded: 4.499 must not print as 4.50. */
const cut = (ratio: number) => (Math.floor(ratio * 100) / 100).toFixed(2);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 0.9rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  input[type="color"] { width: 2.5rem; height: 2rem; padding: 2px; border: 1px solid var(--border-strong); border-radius: 4px; background: var(--surface-2); cursor: pointer; }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .sample { height: 6rem; overflow: hidden; display: flex; align-items: center; justify-content: center; text-align: center; border: 1px solid var(--border-strong); padding: 0 0.6rem; }
  table { width: 100%; margin: 0.9rem 0; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.2rem 0.3rem; text-align: right; border-bottom: 1px solid var(--border); font-weight: 400; }
  th:first-child { text-align: left; width: 44%; }
  thead th { color: var(--muted); }
  td { color: var(--text); }
  p { margin: 0 0 0.5rem; }
  .formula { color: var(--text); min-height: 3em; }
  .readout { margin: 0; min-height: 4.5em; color: var(--text); }
  @media (min-width: 40rem) { .formula { min-height: 1.5em; } .readout { min-height: 3em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>example <select data-key="example">${EXAMPLES.map(e => `<option>${e[0]}</option>`).join("")}<option disabled>your colors</option></select></label>
    <label>text <input type="color" data-key="text"></label>
    <label>background <input type="color" data-key="back"></label>
    <label>size <select data-key="size">${SIZES.map(s => `<option value="${s}">${s} px</option>`).join("")}</select></label>
    <label>weight <select data-key="weight"><option value="400">regular</option><option value="700">bold</option></select></label>
  </div>
  <div class="sample">The quick brown fox</div>
  <table>
    <thead><tr><th scope="col">step</th><th scope="col">text</th><th scope="col">background</th></tr></thead>
    <tbody>
      <tr data-row="hex"><th scope="row">color</th><td></td><td></td></tr>
      ${CHANNELS.map(c => `<tr data-row="${c}"><th scope="row">${c} as linear light</th><td></td><td></td></tr>`).join("")}
      <tr data-row="luminance"><th scope="row">luminance L</th><td></td><td></td></tr>
    </tbody>
  </table>
  <p class="formula"></p>
  <table class="verdicts">
    <thead><tr><th scope="col">level</th><th scope="col">needs</th><th scope="col">result</th></tr></thead>
    <tbody>
      <tr><th scope="row">AA (1.4.3)</th><td></td><td></td></tr>
      <tr><th scope="row">AAA (1.4.6)</th><td></td><td></td></tr>
    </tbody>
  </table>
  <p class="readout" role="status"></p>`;

class ContrastSteps extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.load(0);
    root.addEventListener("input", event => {
      const control = event.target as HTMLInputElement | HTMLSelectElement;
      if (control.dataset.key === "example") {
        this.load((control as HTMLSelectElement).selectedIndex);
        return;
      }
      if (control.type === "color") {
        this.field("example").selectedIndex = EXAMPLES.length;
      }
      this.render();
    });
  }

  field<T extends HTMLElement = HTMLSelectElement>(key: string) {
    return this.shadowRoot!.querySelector<T>(`[data-key="${key}"]`)!;
  }

  load(index: number) {
    const [, text, back] = EXAMPLES[index] ?? EXAMPLES[0];
    this.field<HTMLInputElement>("text").value = text;
    this.field<HTMLInputElement>("back").value = back;
    if (!this.field("size").dataset.ready) {
      this.field("size").value = "16";
      this.field("size").dataset.ready = "yes";
    }
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const hex = ["text", "back"].map(
      key => this.field<HTMLInputElement>(key).value,
    );
    const size = Number(this.field("size").value);
    const weight = Number(this.field("weight").value);
    const [text, back] = hex.map(measure);

    const sample = root.querySelector<HTMLElement>(".sample")!;
    sample.style.color = hex[0];
    sample.style.background = hex[1];
    sample.style.fontSize = `${size}px`;
    sample.style.fontWeight = String(weight);

    const fill = (row: string, values: string[]) => {
      root
        .querySelectorAll(`[data-row="${row}"] td`)
        .forEach((cell, i) => (cell.textContent = values[i]));
    };
    fill("hex", hex);
    CHANNELS.forEach((channel, i) => {
      fill(
        channel,
        [text, back].map(c => `${c.bytes[i]} → ${c.parts[i].toFixed(4)}`),
      );
    });
    fill(
      "luminance",
      [text, back].map(c => c.luminance.toFixed(4)),
    );

    const light = Math.max(text.luminance, back.luminance);
    const dark = Math.min(text.luminance, back.luminance);
    const ratio = (light + 0.05) / (dark + 0.05);
    root.querySelector(".formula")!.textContent =
      `ratio = (${light.toFixed(4)} + 0.05) / (${dark.toFixed(4)} + 0.05) = ${cut(ratio)} : 1`;

    // WCAG's "large": 18 pt (24 px), or 14 pt (about 18.7 px) when bold.
    const large = size >= 24 || (weight >= 700 && size >= 18.66);
    const needs = large ? [3, 4.5] : [4.5, 7];
    const passes = needs.map(need => ratio >= need);
    root.querySelectorAll(".verdicts tbody tr").forEach((row, i) => {
      const cells = row.querySelectorAll("td");
      cells[0].textContent = `${needs[i]} : 1`;
      cells[1].textContent = passes[i] ? "passes" : "fails";
    });

    let outcome = "fails both levels";
    if (passes[1]) outcome = "passes AA and AAA";
    else if (passes[0]) outcome = "passes AA and fails AAA";
    root.querySelector(".readout")!.textContent =
      `${size} px ${weight >= 700 ? "bold" : "regular"} counts as ${large ? "large" : "normal"} text. At ${cut(ratio)} : 1 this pair ${outcome}.`;
  }
}

customElements.define("gr-contrast-steps", ContrastSteps);
