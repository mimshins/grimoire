/**
 * <gr-chunk-boundaries> — one small "file" of text cut two ways. Pick an edit
 * and see which pieces are new and must be uploaded: fixed-size blocks against
 * content-defined chunks. A new piece is marked by a bar under its characters;
 * the readout states the counts in text.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const TEXT = "the quick brown fox jumps over the lazy dog, then naps all day.";
const BLOCK = 8;
const COLS = 32;
const CELL = 10;
const LINE = 20;
const ROWS = Math.ceil((TEXT.length + 1) / COLS);

type Edit = { label: string; apply: (text: string) => string };

const EDITS: Record<string, Edit> = {
  none: { label: "no edit", apply: text => text },
  start: { label: "insert at start", apply: text => `X${text}` },
  middle: {
    label: "insert in middle",
    apply: text => `${text.slice(0, 30)}X${text.slice(30)}`,
  },
  over: {
    label: "overwrite one",
    apply: text => `${text.slice(0, 30)}X${text.slice(31)}`,
  },
  append: { label: "append", apply: text => `${text}X` },
};

function fixed(text: string) {
  return text.match(new RegExp(`.{1,${BLOCK}}`, "g"))!;
}

/* Cut where a hash of the last three characters hits, 4 to 16 long. */
function byContent(text: string) {
  const pieces: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const length = i + 1 - start;
    let h = 0;
    for (const char of text.slice(Math.max(0, i - 2), i + 1)) {
      h = (h * 31 + char.charCodeAt(0)) >>> 0;
    }
    if ((length >= 4 && h % 5 === 0) || length >= 16) {
      pieces.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < text.length) pieces.push(text.slice(start));
  return pieces;
}

const LANES = [
  { name: "Fixed blocks of 8", cut: fixed },
  { name: "Cut by content", cut: byContent },
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  h4 { margin: 0 0 0.3rem; font: 600 0.75rem var(--font-mono); color: var(--text); }
  svg { display: block; width: 100%; max-width: 40rem; height: auto; margin-bottom: 1rem; shape-rendering: crispEdges; }
  text { font: 9px var(--font-mono); fill: var(--text-2); text-anchor: middle; }
  text.new { fill: var(--text); font-weight: 700; }
  .cut { stroke: var(--text-2); stroke-width: 1; }
  .send { fill: var(--series-2); }
  .readout { margin: 0; min-height: 6em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

class ChunkBoundaries extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    const buttons = Object.entries(EDITS)
      .map(
        ([key, edit]) =>
          `<button type="button" data-edit="${key}">${edit.label}</button>`,
      )
      .join("");
    const lanes = LANES.map(
      lane =>
        `<h4>${lane.name}</h4><svg viewBox="0 0 ${COLS * CELL + 2} ${ROWS * LINE}" role="img"></svg>`,
    ).join("");
    root.innerHTML = `<div class="controls" role="group" aria-label="Edit to make">${buttons}</div>${lanes}<p class="readout" role="status"></p>`;
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (button) this.render(button.dataset.edit!);
    });
    this.render("start");
  }

  render(key: string) {
    const after = EDITS[key].apply(TEXT);
    const svgs = this.shadowRoot!.querySelectorAll("svg");
    const results = LANES.map((lane, index) => {
      const known = new Set(lane.cut(TEXT));
      const pieces = lane.cut(after);
      let at = 0;
      let marks = "";
      let count = 0;
      let chars = 0;
      for (const piece of pieces) {
        const isNew = !known.has(piece);
        if (isNew) {
          count++;
          chars += piece.length;
        }
        for (let i = 0; i < piece.length; i++, at++) {
          const x = (at % COLS) * CELL + 1;
          const y = Math.floor(at / COLS) * LINE;
          if (i === 0) {
            marks += `<line class="cut" x1="${x}" x2="${x}" y1="${y + 1}" y2="${y + 17}"/>`;
          }
          if (isNew) {
            marks += `<rect class="send" x="${x}" y="${y + 14}" width="${CELL}" height="3"/>`;
          }
          const char = after[at] === " " ? "␣" : after[at];
          marks += `<text class="${isNew ? "new" : ""}" x="${x + CELL / 2}" y="${y + 11}">${char}</text>`;
        }
      }
      const summary = `${count} of ${pieces.length} ${index ? "chunks" : "blocks"} (${chars} of ${after.length} characters)`;
      svgs[index].setAttribute(
        "aria-label",
        `${lane.name}: ${pieces.join(" | ")}. To upload: ${summary}.`,
      );
      svgs[index].innerHTML = marks;
      return summary;
    });
    for (const button of this.shadowRoot!.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.edit === key));
    }
    this.shadowRoot!.querySelector(".readout")!.textContent =
      `Edit: ${EDITS[key].label}. Fixed blocks must upload ${results[0]}. Cut by content must upload ${results[1]}.`;
  }
}

customElements.define("gr-chunk-boundaries", ChunkBoundaries);
