/**
 * <gr-rerank-depth> — two-stage retrieval with toy data. The reader sets how
 * many passages are fetched and kept, and sees whether the right one reaches
 * the model. State is shown in text and outline, not in color alone.
 *
 * No attributes. Authoring contract: docs/figures.md.
 */
const TOTAL = 40;
const SLOTS = 10;

/** `right` and `higher` are first-search ranks. `higher`: passages the toy reranker scores above the right one. */
const QUESTIONS = {
  buried: { name: "right passage buried", right: 17, higher: [2] },
  easy: { name: "right passage near the top", right: 3, higher: [] },
  traps: { name: "traps far down", right: 6, higher: [4, 23, 31, 38] },
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 0.6rem 1.25rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
  label:has(select) { justify-self: start; }
  select { min-width: 0; max-width: 100%; }
  input[type="range"] { flex: 1 1 6rem; min-width: 0; accent-color: var(--accent); }
  input[type="checkbox"] { accent-color: var(--accent); }
  output { min-width: 2ch; color: var(--text); font-variant-numeric: tabular-nums; }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  p.head { margin: 0 0 0.35rem; }
  ol { list-style: none; margin: 0 0 1rem; padding: 0; display: grid; gap: 3px; font-variant-numeric: tabular-nums; }
  li { box-sizing: border-box; min-width: 0; height: 2.9rem; padding: 0.15rem 0; border: 1px solid var(--border-strong); text-align: center; white-space: pre; overflow: hidden; }
  .all { grid-template-columns: repeat(8, minmax(0, 1fr)); }
  .kept { grid-template-columns: repeat(5, minmax(0, 1fr)); margin: 0; }
  li.out { border-style: dashed; border-color: var(--border); color: var(--muted); }
  li.in { color: var(--text); }
  li.chosen { background: var(--surface-2); border: 3px solid var(--accent); padding: 0; }
  li.right { font-weight: 700; }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>question <select name="question"></select></label>
    <label>fetch <input type="range" name="fetch" min="5" max="${TOTAL}" step="1" value="10"> <output></output></label>
    <label>keep <input type="range" name="keep" min="1" max="${SLOTS}" step="1" value="3"> <output></output></label>
    <label><input type="checkbox" name="rerank" checked> reranker on</label>
  </div>
  <p class="readout" role="status"></p>
  <p class="head">First search, ranks 1 to ${TOTAL}</p>
  <ol class="all"></ol>
  <p class="head">Sent to the model, in order</p>
  <ol class="kept"></ol>`;

class RerankDepth extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const select = root.querySelector("select")!;
    for (const [key, { name }] of Object.entries(QUESTIONS)) {
      select.add(new Option(name, key));
    }
    root.addEventListener("input", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const input = (name: string) =>
      root.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
    const question =
      QUESTIONS[root.querySelector("select")!.value as keyof typeof QUESTIONS];
    const fetched = Number(input("fetch").value);
    const keep = Number(input("keep").value);
    const reranking = input("rerank").checked;
    const [fetchedOut, keepOut] = root.querySelectorAll("output");
    fetchedOut.textContent = String(fetched);
    keepOut.textContent = String(keep);

    const { right } = question;
    const higher: number[] = question.higher;
    const candidates = Array.from({ length: fetched }, (_, i) => i + 1);
    // Toy scores: the listed passages, then the right one, then the rest.
    const score = (rank: number) =>
      higher.includes(rank)
        ? 2 + 1 / rank
        : rank === right
          ? 1
          : ((rank * 7) % 41) / 41;
    const order = reranking
      ? candidates.toSorted((a, b) => score(b) - score(a))
      : candidates;
    const kept = order.slice(0, keep);
    const place = order.indexOf(right) + 1;

    const cells = Array.from({ length: TOTAL }, (_, i) => {
      const rank = i + 1;
      const state =
        rank > fetched ? "out" : kept.includes(rank) ? "chosen" : "in";
      const mark =
        rank === right
          ? "R"
          : reranking && rank <= fetched && higher.includes(rank)
            ? "+"
            : "";
      return `<li class="${state}${rank === right ? " right" : ""}">${rank}\n${mark}</li>`;
    });
    root.querySelector(".all")!.innerHTML = cells.join("");
    root.querySelector(".kept")!.innerHTML = Array.from(
      { length: SLOTS },
      (_, i) => {
        const rank = kept[i];
        if (rank === undefined) {
          return `<li class="out">${i < keep ? "empty" : "not\nused"}</li>`;
        }
        const isRight = rank === right;
        return `<li class="in${isRight ? " right" : ""}">#${rank}\n${isRight ? "R" : ""}</li>`;
      },
    ).join("");

    const scored = reranking
      ? `The reranker scored ${fetched} pairs.`
      : "No pair was scored.";
    const verdict = !place
      ? `The model does not get the right passage. It is at rank ${right}, so fetching ${fetched} never picks it up.`
      : place > keep
        ? `The model does not get the right passage. It was fetched, but it sits at position ${place} and only ${keep} are kept.`
        : `The model gets the right passage, at position ${place} of ${kept.length}.`;
    root.querySelector(".readout")!.textContent = `${verdict} ${scored}`;
  }
}

customElements.define("gr-rerank-depth", RerankDepth);
