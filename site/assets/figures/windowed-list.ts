/**
 * <gr-windowed-list> — a real virtualized list. The reader picks the number of
 * rows and the overscan, scrolls, and sees which rows exist in the DOM and the
 * arithmetic that chose them. Row height and viewport are fixed, so the same
 * scroll position gives the same numbers on every machine.
 */
const ROW = 32;
const VIEW = 8 * ROW;
const COUNTS = [100, 10_000, 100_000];
const OVERSCANS = [0, 2, 5, 10];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible, .view:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  .stage { display: grid; grid-template-columns: minmax(0, 14rem) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
  .view { height: ${VIEW}px; overflow: auto; overflow-anchor: none; border: 1px solid var(--border-strong); background: var(--surface); }
  ul { position: relative; list-style: none; margin: 0; padding: 0; }
  li { position: absolute; left: 0; right: 0; height: ${ROW}px; box-sizing: border-box; padding: 2px 6px; border-bottom: 1px solid var(--border); }
  li button { width: 100%; height: 100%; padding: 0 0.5rem; text-align: left; white-space: nowrap; }
  dl { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); gap: 0.15rem 0.75rem; margin: 0 0 0.75rem; font-variant-numeric: tabular-nums; }
  dt { color: var(--muted); }
  dd { margin: 0; color: var(--text); white-space: nowrap; }
  .cells { display: flex; flex-wrap: wrap; gap: 3px; align-content: flex-start; height: 25px; margin-bottom: 0.75rem; }
  .cells i { width: 11px; height: 11px; box-sizing: border-box; border: 1px solid var(--accent); }
  .cells i.seen { background: var(--accent); }
  .readout { margin: 0; min-height: 7.5em; color: var(--text); }
  @media (max-width: 38rem) { .stage { grid-template-columns: minmax(0, 1fr); } }
  @media print { .controls { display: none; } }
`);

const options = (values: number[], chosen: number) =>
  values
    .map(
      v =>
        `<option value="${v}"${v === chosen ? " selected" : ""}>${v.toLocaleString("en-US")}</option>`,
    )
    .join("");

const pick = (values: number[], raw: string | null, fallback: number) =>
  values.includes(Number(raw ?? fallback)) ? Number(raw ?? fallback) : fallback;

class WindowedList extends HTMLElement {
  declare count: number;
  declare overscan: number;
  declare view: HTMLElement;
  declare list: HTMLUListElement;
  declare cells: HTMLElement;
  declare readout: HTMLElement;
  declare values: HTMLElement[];
  /** Number of the focused row that was removed, or 0. */
  declare lost: number;
  /** Mounted rows by index. */
  declare mounted: Map<number, HTMLLIElement>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    this.count = pick(COUNTS, this.getAttribute("rows"), 10_000);
    this.overscan = pick(OVERSCANS, this.getAttribute("overscan"), 2);
    this.mounted = new Map();
    this.lost = 0;
    root.innerHTML = `
      <div class="controls" role="group" aria-label="Figure controls">
        <label>rows <select data-set="count">${options(COUNTS, this.count)}</select></label>
        <label>overscan <select data-set="overscan">${options(OVERSCANS, this.overscan)}</select></label>
        <button type="button" data-go="0">top</button>
        <button type="button" data-go="0.5">middle</button>
        <button type="button" data-go="1">end</button>
      </div>
      <div class="stage">
        <div class="view" tabindex="0" role="region" aria-label="Virtualized list, scrollable"><ul role="list"></ul></div>
        <div>
          <dl>
            <dt>scrollTop</dt><dd></dd>
            <dt>first seen</dt><dd></dd>
            <dt>last seen</dt><dd></dd>
            <dt>rendered</dt><dd></dd>
            <dt>row start</dt><dd></dd>
            <dt>spacer</dt><dd></dd>
          </dl>
          <div class="cells" aria-hidden="true"></div>
          <p class="readout" role="status"></p>
        </div>
      </div>`;
    this.view = root.querySelector<HTMLElement>(".view")!;
    this.list = root.querySelector("ul")!;
    this.cells = root.querySelector<HTMLElement>(".cells")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.values = [...root.querySelectorAll("dd")];

    this.view.addEventListener("scroll", () => this.render());
    // The loss message stays until the reader focuses something again.
    root.addEventListener("focusin", event => {
      if (event.target === this.view || !this.lost) return;
      this.lost = 0;
      this.render();
    });
    root.addEventListener("change", event => {
      const select = event.target as HTMLSelectElement;
      this[select.dataset.set as "count" | "overscan"] = Number(select.value);
      this.render();
    });
    root.addEventListener("click", event => {
      const go = (event.target as Element).closest<HTMLElement>("[data-go]");
      if (!go) return;
      this.view.scrollTop = Number(go.dataset.go) * (this.count * ROW - VIEW);
      this.render();
    });
    this.render();
  }

  row(index: number) {
    const item = document.createElement("li");
    item.style.top = `${index * ROW}px`;
    item.setAttribute("aria-posinset", String(index + 1));
    item.innerHTML = `<button type="button">Row ${index + 1}</button>`;
    return item;
  }

  render() {
    const root = this.shadowRoot!;
    const focused = root.activeElement?.closest("li");
    this.list.style.height = `${this.count * ROW}px`;
    const top = Math.min(this.view.scrollTop, this.count * ROW - VIEW);
    const first = Math.floor(top / ROW);
    const last = Math.min(this.count - 1, Math.ceil((top + VIEW) / ROW) - 1);
    const start = Math.max(0, first - this.overscan);
    const end = Math.min(this.count - 1, last + this.overscan);

    for (const [index, item] of this.mounted) {
      if (index >= start && index <= end) continue;
      if (item === focused) this.lost = index + 1;
      item.remove();
      this.mounted.delete(index);
    }
    // Insert only the missing rows: moving a row would drop its focus.
    let next: ChildNode | null = this.list.firstChild;
    for (let index = start; index <= end; index++) {
      let item = this.mounted.get(index);
      if (item) {
        next = item.nextSibling;
      } else {
        item = this.row(index);
        this.mounted.set(index, item);
        this.list.insertBefore(item, next);
      }
      item.setAttribute("aria-setsize", String(this.count));
    }

    const size = end - start + 1;
    const number = (n: number) => n.toLocaleString("en-US");
    [
      `${number(Math.round(top))} px`,
      `row ${number(first + 1)}`,
      `row ${number(last + 1)}`,
      `${number(start + 1)} to ${number(end + 1)}`,
      `at ${number(start * ROW)} px`,
      `${number(this.count * ROW)} px`,
    ].forEach((text, i) => (this.values[i].textContent = text));
    this.cells.innerHTML = Array.from({ length: size }, (_, i) => {
      const seen = start + i >= first && start + i <= last;
      return `<i class="${seen ? "seen" : ""}"></i>`;
    }).join("");
    const message = `The list has ${number(this.count)} rows. The DOM holds ${size} of them: ${last - first + 1} in view and ${size - (last - first + 1)} as overscan.`;
    this.readout.textContent = this.lost
      ? `${message} Row ${number(this.lost)} had focus and was removed, so focus is lost.`
      : message;
  }
}

customElements.define("gr-windowed-list", WindowedList);
