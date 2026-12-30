/**
 * <gr-embedding-neighbors> — a toy embedding map. Pick a query and see which
 * texts lie near it, including one near neighbor that does not answer it. The
 * points are placed by hand on a flat plane, not produced by any model.
 *
 * Authoring contract for interactive figures: docs/figures.md. Every text keeps
 * one row in every state and the readout reserves its height, so nothing moves.
 */
type Point = readonly [number, number];
type Doc = { text: string; at: Point };
/** `right` and `trap` are positions in DOCS. */
type Query = {
  name: string;
  text: string;
  at: Point;
  right: number;
  trap: number;
  why: string;
};

const DOCS: readonly Doc[] = [
  { text: "Turn on two-factor login", at: [24, 82] },
  { text: "Turn off two-factor login", at: [34, 74] },
  { text: "Change your password", at: [14, 66] },
  { text: "Error E-4012: card declined", at: [72, 80] },
  { text: "Error E-4021: card expired", at: [82, 72] },
  { text: "Update the card on file", at: [66, 62] },
  { text: "Export invoices as CSV", at: [78, 22] },
  { text: "Download last month's receipts", at: [86, 34] },
  { text: "Support hours, Monday to Friday", at: [30, 14] },
  { text: "Newsletter: exports, passwords, holiday closing", at: [48, 44] },
];

const QUERIES: readonly Query[] = [
  {
    name: "Negation",
    text: "How do I turn two-factor login off?",
    at: [25, 78],
    right: 1,
    trap: 0,
    why: "it asks for the opposite action",
  },
  {
    name: "Exact code",
    text: "What does E-4012 mean?",
    at: [80, 75],
    right: 3,
    trap: 4,
    why: "its code differs by two swapped digits",
  },
  {
    name: "Mixed page",
    text: "Which days is support closed for holidays?",
    at: [34, 22],
    right: 9,
    trap: 8,
    why: "it shares the topic but says nothing about holidays",
  },
];

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** Map toy coordinates (0–100, y up) into the SVG. */
const x = (p: Point) => p[0] * 3.2 + 8;
const y = (p: Point) => 248 - p[1] * 2.4;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); text-decoration: underline; text-underline-offset: 3px; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  svg { display: block; box-sizing: border-box; width: 100%; max-width: 30rem; margin: 0 auto 0.9rem; border: 1px solid var(--border); }
  svg text { font: 11px var(--font-mono); fill: var(--text); }
  .dot { fill: var(--text-2); }
  .link { stroke: var(--border-strong); stroke-width: 1.5; }
  .query { fill: var(--accent); }
  .ring { fill: none; stroke: var(--text); stroke-width: 1.5; }
  .cross { stroke: var(--text); stroke-width: 1.5; }
  ol { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: 1.75rem 2.5rem minmax(0, 1fr) 5.5rem; gap: 0.5rem; margin: 0; padding: 0.2rem 0; border-top: 1px solid var(--border); font-variant-numeric: tabular-nums; }
  li.near { color: var(--text); }
  li b { font-weight: 600; color: var(--text); }
  @media (max-width: 30rem) { .readout { min-height: 10.5em; } li { grid-template-columns: 1.25rem 2rem minmax(0, 1fr) 4.5rem; gap: 0.35rem; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Query">
    ${QUERIES.map((q, i) => `<button type="button" data-query="${i}" aria-pressed="false">${q.name}</button>`).join("")}
  </div>
  <p class="readout" role="status"></p>
  <svg viewBox="0 0 340 260" aria-hidden="true">
    <g class="links"></g>
    ${DOCS.map((d, i) => `<rect class="dot" x="${x(d.at) - 3}" y="${y(d.at) - 3}" width="6" height="6"/><text x="${x(d.at) + 10}" y="${y(d.at) + 4}">${i + 1}</text>`).join("")}
    <rect class="ring" width="14" height="14"/>
    <path class="cross"/>
    <path class="query"/>
  </svg>
  <ol aria-label="All texts, nearest first: number, distance, text"></ol>`;

class EmbeddingNeighbors extends HTMLElement {
  #picked = 0;
  #rows: HTMLLIElement[] = [];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.#rows = DOCS.map((d, i) => {
      const row = document.createElement("li");
      row.innerHTML = `<span>${i + 1}</span><span></span><span>${d.text}</span><b></b>`;
      return row;
    });
    for (const button of root.querySelectorAll("button")) {
      button.addEventListener("click", () => {
        this.#picked = Number(button.dataset["query"]);
        this.#draw();
      });
    }
    this.#draw();
  }

  #draw() {
    const root = this.shadowRoot!;
    const query = QUERIES[this.#picked]!;
    const ranked = DOCS.map((d, i) => ({
      i,
      far: distance(query.at, d.at),
    })).toSorted((a, b) => a.far - b.far);

    root.querySelectorAll("button").forEach((button, i) => {
      button.setAttribute("aria-pressed", String(i === this.#picked));
    });
    const list = root.querySelector("ol")!;
    ranked.forEach(({ i, far }, rank) => {
      const row = this.#rows[i]!;
      row.classList.toggle("near", rank < 3);
      row.children[1]!.textContent = far.toFixed(0);
      row.children[3]!.textContent =
        i === query.right ? "□ answers" : i === query.trap ? "× misleads" : "";
      list.append(row);
    });

    const [qx, qy] = [x(query.at), y(query.at)];
    root.querySelector(".links")!.innerHTML = ranked
      .slice(0, 3)
      .map(
        ({ i }) =>
          `<line class="link" x1="${qx}" y1="${qy}" x2="${x(DOCS[i]!.at)}" y2="${y(DOCS[i]!.at)}"/>`,
      )
      .join("");
    root
      .querySelector("path.query")!
      .setAttribute("d", `M${qx} ${qy - 7}l7 7-7 7-7-7z`);
    const right = DOCS[query.right]!.at;
    const ring = root.querySelector(".ring")!;
    ring.setAttribute("x", String(x(right) - 7));
    ring.setAttribute("y", String(y(right) - 7));
    const trap = DOCS[query.trap]!.at;
    root
      .querySelector(".cross")!
      .setAttribute("d", `M${x(trap) - 6} ${y(trap) - 6}l12 12m0-12-12 12`);

    const rank = (doc: number) => ranked.findIndex(r => r.i === doc) + 1;
    root.querySelector(".readout")!.textContent =
      `Query: “${query.text}” Text ${query.trap + 1} ranks ${rank(query.trap)}, but ${query.why}. ` +
      `Text ${query.right + 1}, which answers, ranks ${rank(query.right)}.`;
  }
}

customElements.define("gr-embedding-neighbors", EmbeddingNeighbors);
