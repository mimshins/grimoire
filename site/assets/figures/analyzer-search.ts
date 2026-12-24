/**
 * <gr-analyzer-search> — a search engine over six fixed documents. The reader
 * switches analyzer steps on and off and picks a query, and sees the terms each
 * document is indexed under, the postings list of each query term, which
 * documents match, and their order. Text is the primary encoding: a matched
 * term is bracketed, a matching document carries its rank and a filled mark.
 *
 * It simplifies: the stemmer and the stop list are small fixed tables that know
 * lowercase words only, a document matches when it holds any query term, and
 * the score is the sum of 1 ÷ (documents holding the term) — not BM25.
 *
 * Attributes: `steps` (steps on at the start, e.g. "lowercase,stem") and
 * `query` (position of the starting query, from 0).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; every row and line exists in every state and no line
 * wraps differently, so the figure never shifts.
 */
const DOCS = [
  "Running shoes for the trail",
  "She runs every morning",
  "The runner ran a marathon",
  "Trail maps and guides",
  "A guide to running",
  "Shoe repair shop",
];
const QUERIES = ["Running", "runs", "running shoes", "The Trail", "guide"];
const STOP = new Set(["a", "and", "for", "the", "to"]);
const STEMS: Record<string, string> = {
  running: "run",
  runs: "run",
  shoes: "shoe",
  maps: "map",
  guides: "guide",
};
type Analyzer = { lowercase: boolean; stop: boolean; stem: boolean };
type Step = keyof Analyzer | "same";

const STEPS: Record<Step, [label: string, on: string, off: string]> = {
  lowercase: [
    "lowercase",
    "Lowercase on: Running and running are one term.",
    "Lowercase off: Running and running are two terms again.",
  ],
  stop: [
    "remove stop words",
    "Stop words on: a, and, for, the, to are not indexed.",
    "Stop words off: every word is indexed.",
  ],
  stem: [
    "stem",
    "Stemming on: running and runs both become run.",
    "Stemming off: run, runs, and running are three terms.",
  ],
  same: [
    "analyze the query the same way",
    "The query now goes through the same steps as the documents.",
    "The query is looked up exactly as typed, whatever the index holds.",
  ],
};
const MAX_TERMS = 2;

function analyze(text: string, on: Analyzer) {
  let tokens = text.split(/\W+/).filter(Boolean);
  if (on.lowercase) tokens = tokens.map(token => token.toLowerCase());
  if (on.stop) tokens = tokens.filter(token => !STOP.has(token));
  if (on.stem) tokens = tokens.map(token => STEMS[token] ?? token);
  return tokens;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; gap: 0.45rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .group { display: flex; flex-wrap: wrap; gap: 0.2rem 0.9rem; align-items: center; }
  .name { color: var(--text); font-weight: 600; }
  label { display: inline-flex; gap: 0.35rem; align-items: center; cursor: pointer; white-space: nowrap; }
  input { margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stage { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 1.75rem; align-items: start; }
  ol, ul { list-style: none; margin: 0; padding: 0; }
  .docs { display: grid; gap: 0.45rem; }
  .docs li { display: grid; grid-template-columns: 8px 2ch 27ch 8ch; column-gap: 1ch; align-items: center; white-space: nowrap; color: var(--muted); }
  .mark { width: 8px; height: 8px; box-sizing: border-box; border: 1px solid var(--border-strong); }
  .terms { grid-column: 3 / -1; }
  .rank { text-align: right; font-variant-numeric: tabular-nums; }
  li.hit { color: var(--text-2); }
  li.hit .mark { border: 0; background: var(--series-1); }
  li.hit .id, li.hit .rank, b { color: var(--text); font-weight: 600; }
  .panel { display: grid; gap: 0.9rem; align-content: start; }
  .readout { margin: 0; min-height: 9em; color: var(--text); }
  .postings { display: grid; gap: 0.25rem; }
  .postings li { min-height: 1.5em; white-space: nowrap; }
  .caption { color: var(--muted); }
  @container (max-width: 36rem) { .stage { grid-template-columns: minmax(0, 1fr); gap: 1rem; } .panel { order: -1; } .readout { min-height: 7.5em; } }
  @container (max-width: 20rem) { .docs, .postings { font-size: 0.65rem; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <div class="group">
      <span class="name">analyzer</span>
      ${Object.entries(STEPS)
        .map(
          ([step, [text]]) =>
            `<label><input type="checkbox" data-step="${step}">${text}</label>`,
        )
        .join("")}
    </div>
    <div class="group" role="radiogroup" aria-label="Query">
      <span class="name">query</span>
      ${QUERIES.map((query, i) => `<label><input type="radio" name="query" value="${i}">${query}</label>`).join("")}
    </div>
  </div>
  <div class="stage">
    <ol class="docs" aria-label="Documents, with the terms each is indexed under">
      ${DOCS.map((text, i) => `<li><span class="mark"></span><span class="id">D${i + 1}</span><span>${text}</span><span class="rank"></span><span class="terms"></span></li>`).join("")}
    </ol>
    <div class="panel">
      <p class="readout" role="status"></p>
      <ul class="postings" aria-label="Postings list of each query term">
        <li class="caption">term → documents that hold it</li>
        ${"<li></li>".repeat(MAX_TERMS)}
      </ul>
    </div>
  </div>`;

class AnalyzerSearch extends HTMLElement {
  declare parts: {
    steps: HTMLInputElement[];
    queries: HTMLInputElement[];
    docs: HTMLLIElement[];
    postings: HTMLLIElement[];
    readout: HTMLElement;
  };
  declare on: Record<Step, boolean>;
  /** Position of the picked query in `QUERIES`. */
  declare query: number;
  declare note: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      steps: [...root.querySelectorAll<HTMLInputElement>("[data-step]")],
      queries: [...root.querySelectorAll<HTMLInputElement>('[name="query"]')],
      docs: [...root.querySelectorAll<HTMLLIElement>(".docs li")],
      postings: [...root.querySelectorAll<HTMLLIElement>(".postings li")].slice(
        1,
      ),
      readout: root.querySelector<HTMLElement>(".readout")!,
    };
    const initial = (this.getAttribute("steps") ?? "lowercase").split(",");
    this.on = { same: true } as Record<Step, boolean>;
    for (const step of ["lowercase", "stop", "stem"] as const) {
      this.on[step] = initial.includes(step);
    }
    const start = Number(this.getAttribute("query") ?? 0);
    this.query = QUERIES[start] ? start : 0;
    this.note = "Switch a step on or off, or pick another query.";
    for (const input of this.parts.steps) {
      input.checked = this.on[input.dataset.step as Step];
    }
    this.parts.queries[this.query].checked = true;
    this.render();

    root.addEventListener("change", event => {
      const { step } = (event.target as HTMLInputElement).dataset as {
        step?: Step;
      };
      if (step) {
        this.on[step] = (event.target as HTMLInputElement).checked;
        this.note = STEPS[step][this.on[step] ? 1 : 2];
      } else {
        this.query = Number((event.target as HTMLInputElement).value);
        this.note = "";
      }
      this.render();
    });
  }

  render() {
    const none = { lowercase: false, stop: false, stem: false };
    const query = QUERIES[this.query];
    const asked = [...new Set(analyze(query, this.on.same ? this.on : none))];
    const indexed = DOCS.map(text => analyze(text, this.on));
    const lists = asked.map(term =>
      indexed.flatMap((terms, i) => (terms.includes(term) ? [i] : [])),
    );
    const scores = DOCS.map((_, i) =>
      lists.reduce(
        (sum, list) => sum + (list.includes(i) ? 1 / list.length : 0),
        0,
      ),
    );
    const order = DOCS.map((_, i) => i)
      .filter(i => scores[i] > 0)
      .toSorted((a, b) => scores[b] - scores[a] || a - b);

    this.parts.docs.forEach((row, i) => {
      const place = order.indexOf(i);
      row.classList.toggle("hit", place >= 0);
      row.querySelector(".rank")!.textContent =
        place >= 0 ? `#${place + 1} ${scores[i].toFixed(2)}` : "no match";
      const terms = indexed[i].map(term =>
        asked.includes(term) ? `<b>[${term}]</b>` : term,
      );
      row.querySelector(".terms")!.innerHTML = `→ ${terms.join(" ")}`;
    });
    this.parts.postings.forEach((line, i) => {
      const found = (lists[i] ?? []).map(doc => `D${doc + 1}`).join(" ");
      line.textContent =
        i < asked.length ? `${asked[i]} → ${found || "no document"}` : "—";
    });
    const best = order.map(i => `D${i + 1}`).join(", ");
    const result = order.length
      ? `${order.length} of ${DOCS.length} documents match, best first: ${best}.`
      : `No document matches: the index holds no such term.`;
    const lookup = `“${query}” is looked up as ${asked.join(" + ")}.`;
    this.parts.readout.textContent = [this.note, lookup, result]
      .filter(Boolean)
      .join(" ");
  }
}

customElements.define("gr-analyzer-search", AnalyzerSearch);
