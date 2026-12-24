/**
 * <gr-passage-top-k> — toy retrieval. Move k and see which passages enter the
 * prompt, when the second needed passage arrives, when a look-alike slips in,
 * and what the input costs. The ranking and sizes are invented.
 *
 * Authoring contract for interactive figures: docs/figures.md. Every passage
 * has a row in every state and the readout reserves its height.
 */
type Kind = "needed" | "look-alike" | "other";
type Passage = { text: string; tokens: number; kind: Kind };

// In the order a search might rank them for the question in the figure.
const PASSAGES: readonly Passage[] = [
  { text: "Laptops: return within 30 days", tokens: 180, kind: "needed" },
  { text: "2023 policy (old): 14 days", tokens: 210, kind: "look-alike" },
  { text: "How to print a return label", tokens: 320, kind: "other" },
  { text: "Laptop warranty: two years", tokens: 260, kind: "other" },
  { text: "Phones: return within 30 days", tokens: 190, kind: "look-alike" },
  { text: "Opened items: 15% restocking fee", tokens: 240, kind: "needed" },
  { text: "Refunds arrive in 5 to 10 days", tokens: 200, kind: "other" },
  { text: "Trade-in offers for old laptops", tokens: 350, kind: "other" },
  { text: "Gift card terms", tokens: 400, kind: "other" },
  { text: "Store opening hours", tokens: 150, kind: "other" },
];

const FIXED = 430; // instructions and question
const PRICE = 2; // dollars per million input tokens, a given
const QUESTIONS = 10_000;
const NEEDED = PASSAGES.filter(p => p.kind === "needed").length;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.6rem; align-items: center; color: var(--text); }
  input { accent-color: var(--accent); width: 11rem; max-width: 45vw; }
  output { display: inline-block; min-width: 2ch; font-variant-numeric: tabular-nums; }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .question { margin: 0 0 0.6rem; color: var(--text); }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  ol { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: 2ch 1fr 6.5rem 3.5rem; gap: 0.6rem; align-items: center; padding: 0.25rem 0.4rem; margin: 0; border: 1px dashed var(--border); border-top-width: 0; color: var(--muted); }
  li:first-child { border-top-width: 1px; }
  li.in { border-style: solid; border-color: var(--border-strong); color: var(--text); background: var(--surface-2); }
  .tok { text-align: right; font-variant-numeric: tabular-nums; }
  @media (max-width: 30rem) {
    li { grid-template-columns: 2ch 1fr 3.5rem; row-gap: 0; }
    .num { grid-row: span 2; }
    .mark { grid-column: 2; grid-row: 2; }
    .tok { grid-column: 3; grid-row: 1; }
    .readout { min-height: 10.5em; }
  }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls">
    <label>passages sent, k <input type="range" min="1" max="${PASSAGES.length}" step="1"> <output></output></label>
  </div>
  <p class="question">Question: “Can I return an opened laptop?”</p>
  <p class="readout" role="status"></p>
  <ol aria-label="Passages in rank order">
    ${PASSAGES.map(p => `<li><span class="num"></span><span>${p.text}</span><span class="mark"></span><span class="tok">${p.tokens}</span></li>`).join("")}
  </ol>`;

class PassageTopK extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const slider = root.querySelector("input")!;
    const start = Math.round(Number(this.getAttribute("k") ?? 3));
    slider.value = String(start >= 1 && start <= PASSAGES.length ? start : 3);
    slider.addEventListener("input", () => this.#draw(Number(slider.value)));
    this.#draw(Number(slider.value));
  }

  #draw(k: number) {
    const root = this.shadowRoot!;
    const sent = PASSAGES.slice(0, k);
    const found = sent.filter(p => p.kind === "needed").length;
    const alike = sent.filter(p => p.kind === "look-alike").length;
    const tokens = sent.reduce((sum, p) => sum + p.tokens, FIXED);
    const cost = Math.round((tokens * PRICE * QUESTIONS) / 1_000_000);

    root.querySelector("output")!.textContent = String(k);
    root.querySelectorAll("li").forEach((row, i) => {
      const passage = PASSAGES[i]!;
      const inPrompt = i < k;
      row.classList.toggle("in", inPrompt);
      row.querySelector(".num")!.textContent = String(i + 1);
      row.querySelector(".mark")!.textContent =
        passage.kind === "needed"
          ? inPrompt
            ? "✓ needed"
            : "! missed"
          : passage.kind === "look-alike" && inPrompt
            ? "? look-alike"
            : inPrompt
              ? "· extra"
              : "left out";
    });

    root.querySelector(".readout")!.textContent =
      `With k = ${k}, the prompt holds ${found} of ${NEEDED} needed passages, so recall is ${Math.round((found / NEEDED) * 100)}%. ` +
      `It also holds ${alike} look-alike ${alike === 1 ? "passage" : "passages"}. ` +
      `Input is ${tokens.toLocaleString("en-US")} tokens, about $${cost} per ${QUESTIONS.toLocaleString("en-US")} questions.`;
  }
}

customElements.define("gr-passage-top-k", PassageTopK);
