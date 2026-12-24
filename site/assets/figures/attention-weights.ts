/**
 * <gr-attention-weights> — toy self-attention. Pick a token and see how its
 * query scores every key, and how softmax turns the scores into weights. The
 * causal mask can be switched off. The vectors are invented two-number toys,
 * not the output of any model.
 *
 * Authoring contract for interactive figures: docs/figures.md. Every token has
 * a row in every state and the readout reserves its height, so nothing moves.
 */
type Vec = readonly [number, number];
type Token = { text: string; q: Vec; k: Vec };

const TOKENS: readonly Token[] = [
  { text: "The", q: [0.5, 0.5], k: [0, 0.5] },
  { text: "cat", q: [1, 0.5], k: [2, 0] },
  { text: "sat", q: [2, 0], k: [0, 2] },
  { text: "because", q: [0, 2], k: [0.5, 0.5] },
  { text: "it", q: [2, 0], k: [1, 1] },
  { text: "was", q: [1, 1], k: [0, 1] },
  { text: "tired", q: [2, 0.5], k: [1.5, 0.5] },
];

const vec = ([x, y]: Vec) => `[${x}, ${y}]`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); text-decoration: underline; text-underline-offset: 3px; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  .readout { margin: 0 0 0.9rem; min-height: 3em; color: var(--text); }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.25rem 0.25rem; text-align: left; font-weight: 400; white-space: nowrap; overflow: hidden; border: 0; background: none; font-size: 0.75rem; }
  thead th { color: var(--muted); border-bottom: 1px solid var(--border); }
  .c-token { width: 5.5rem; }
  .c-key { width: 4.75rem; }
  .c-score { width: 3.5rem; }
  .c-pct { width: 4.25rem; text-align: right; }
  .track { display: block; height: 0.7rem; }
  .bar { display: block; height: 100%; background: var(--series-1); }
  tr.picked th { color: var(--text); font-weight: 600; text-decoration: underline; text-underline-offset: 3px; }
  tr.hidden td, tr.hidden th { color: var(--muted); }
  @media (max-width: 30rem) { .c-key { display: none; } .c-token { width: 4.75rem; } .c-score { width: 3rem; } .c-pct { width: 3.75rem; } .readout { min-height: 6em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Token that asks, and mask">
    ${TOKENS.map((t, i) => `<button type="button" data-token="${i}" aria-pressed="false">${t.text}</button>`).join("")}
    <label><input type="checkbox" checked> causal mask</label>
  </div>
  <p class="readout" role="status"></p>
  <table>
    <thead><tr>
      <th class="c-token" scope="col">token</th>
      <th class="c-key" scope="col">key</th>
      <th class="c-score" scope="col">score</th>
      <th scope="col">weight</th>
      <th class="c-pct" scope="col"><span aria-hidden="true">%</span></th>
    </tr></thead>
    <tbody>
      ${TOKENS.map(
        t =>
          `<tr><th class="c-token" scope="row">${t.text}</th><td class="c-key">${vec(t.k)}</td><td class="c-score"></td><td><span class="track"><span class="bar"></span></span></td><td class="c-pct"></td></tr>`,
      ).join("")}
    </tbody>
  </table>`;

class AttentionWeights extends HTMLElement {
  #picked = 4;
  #masked = true;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    for (const button of root.querySelectorAll("button")) {
      button.addEventListener("click", () => {
        this.#picked = Number(button.dataset["token"]);
        this.#draw();
      });
    }
    const mask = root.querySelector("input")!;
    mask.addEventListener("change", () => {
      this.#masked = mask.checked;
      this.#draw();
    });
    this.#draw();
  }

  #draw() {
    const root = this.shadowRoot!;
    const picked = TOKENS[this.#picked]!;
    const scores = TOKENS.map((t, i) =>
      this.#masked && i > this.#picked
        ? null
        : (picked.q[0] * t.k[0] + picked.q[1] * t.k[1]) / Math.SQRT2,
    );
    const exps = scores.map(s => (s === null ? 0 : Math.exp(s)));
    const total = exps.reduce((a, b) => a + b, 0);
    const weights = exps.map(e => e / total);

    root.querySelectorAll("button").forEach((button, i) => {
      button.setAttribute("aria-pressed", String(i === this.#picked));
    });
    root.querySelectorAll("tbody tr").forEach((row, i) => {
      const score = scores[i] ?? null;
      row.classList.toggle("picked", i === this.#picked);
      row.classList.toggle("hidden", score === null);
      row.querySelector(".c-score")!.textContent =
        score === null ? "—" : score.toFixed(2);
      row.querySelector<HTMLElement>(".bar")!.style.width =
        `${(weights[i]! * 100).toFixed(1)}%`;
      row.querySelector("td.c-pct")!.textContent =
        score === null ? "masked" : `${Math.round(weights[i]! * 100)}%`;
    });

    const max = Math.max(...weights);
    // Several toy keys can tie, so name every token that has the largest weight.
    const top = TOKENS.filter((_, i) => max - weights[i]! < 1e-9).map(
      t => `“${t.text}”`,
    );
    const last = top.pop()!;
    const share = `${Math.round(max * 100)}%`;
    const hidden = scores.filter(s => s === null).length;
    root.querySelector(".readout")!.textContent =
      `Toy vectors. “${picked.text}” asks with query ${vec(picked.q)}. ` +
      (top.length
        ? `${top.join(", ")} and ${last} share the largest weight, ${share} each. `
        : `The largest weight, ${share}, goes to ${last}. `) +
      (this.#masked
        ? `The causal mask hides ${hidden} later ${hidden === 1 ? "token" : "tokens"}.`
        : "The mask is off, so later tokens count too.");
  }
}

customElements.define("gr-attention-weights", AttentionWeights);
