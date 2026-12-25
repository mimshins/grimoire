/**
 * <gr-stacking-puzzle> — real DOM, real painting. A menu with z-index 9999
 * lives inside card A; card B has z-index 1. The reader adds a declaration to
 * card A (or moves the menu out), and the readout asks the browser which box is
 * on top where they overlap. Text labels carry the result, not color.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const OPTIONS = [
  "",
  "z-index: 0",
  "opacity: 0.99",
  "transform: translateY(0)",
  "filter: blur(0)",
  "isolation: isolate",
  "will-change: transform",
  "contain: paint",
  "container-type: inline-size",
  "overflow: hidden",
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; max-width: 100%; }
  select { width: 15rem; min-width: 0; }
  input { accent-color: var(--accent); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  .stage { position: relative; isolation: isolate; width: 17rem; max-width: 100%; height: 13rem; margin-inline: auto; color: var(--text); }
  .box { box-sizing: border-box; position: absolute; padding: 0.35rem 0.5rem; background: var(--surface-2); border: 1px solid var(--border-strong); }
  .a { position: relative; width: 14rem; height: 10.5rem; }
  .menu { left: 1rem; top: 2.5rem; width: 12rem; height: 7rem; z-index: 9999; background: var(--surface); border: 2px solid var(--series-1); }
  .b { left: 3rem; top: 6rem; width: 14rem; height: 7rem; z-index: 1; display: flex; align-items: flex-end; border: 2px dashed var(--series-2); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls">
    <label>Also on card A
      <select>${OPTIONS.map(value => `<option value="${value}">${value || "nothing more"}</option>`).join("")}</select>
    </label>
    <label><input type="checkbox"> Move the menu out of card A</label>
  </div>
  <p class="readout" role="status">Card A has only position: relative, and the menu is on top: 9999 is compared with card B's 1.</p>
  <div class="stage">
    <div class="box a">Card A<div class="box menu">Menu, z-index 9999</div></div>
    <div class="box b">Card B, z-index 1</div>
  </div>`;

class StackingPuzzle extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const select = root.querySelector("select")!;
    const checkbox = root.querySelector("input")!;
    const readout = root.querySelector<HTMLElement>(".readout")!;
    const stage = root.querySelector<HTMLElement>(".stage")!;
    const cardA = root.querySelector<HTMLElement>(".a")!;
    const menu = root.querySelector<HTMLElement>(".menu")!;
    const cardB = root.querySelector<HTMLElement>(".b")!;

    const update = (changed: boolean) => {
      const extra = select.value;
      cardA.style.cssText = extra;
      // Moving the menu keeps its place on screen: card A sits at the origin.
      const out = checkbox.checked;
      (out ? stage : cardA).append(menu);

      // A point inside both the menu and card B.
      const m = menu.getBoundingClientRect();
      const b = cardB.getBoundingClientRect();
      const x = (Math.max(m.left, b.left) + Math.min(m.right, b.right)) / 2;
      const y = (Math.max(m.top, b.top) + Math.min(m.bottom, b.bottom)) / 2;
      const top = root
        .elementsFromPoint(x, y)
        .find(element => element === menu || element === cardB);
      if (!top) {
        if (changed) {
          readout.textContent =
            "Scroll the whole drawing into view to see which box is on top.";
        }
        return;
      }
      const where = out
        ? "The menu is outside card A"
        : extra
          ? `Card A has ${extra}`
          : "Card A has only position: relative";
      readout.textContent =
        top === menu
          ? `${where}, and the menu is on top: 9999 is compared with card B's 1.`
          : `${where}, and card B is on top: card A is a stacking context, so 9999 only counts inside it.`;
    };

    root.addEventListener("change", () => update(true));
    // The browser can only answer for points on screen, so ask once visible.
    new IntersectionObserver(() => update(false), {
      threshold: [0, 1],
    }).observe(stage);
  }
}

customElements.define("gr-stacking-puzzle", StackingPuzzle);
