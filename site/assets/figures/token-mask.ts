/**
 * <gr-token-mask> — toy constrained decoding. Step through one reply to the
 * schema {"priority": "low" | "high"} and see, at each step, which tokens the
 * grammar masks and how the rest share the probability. A token limit can cut
 * the reply short. The vocabulary and probabilities are invented.
 *
 * Authoring contract for interactive figures: docs/figures.md. Every token has
 * a row in every state and the text lines reserve their height.
 */
const VOCAB = [
  "Sure",
  '{"',
  "priority",
  '":"',
  "high",
  "low",
  "urgent",
  '"}',
  ',"',
  "<end>",
] as const;
type Token = (typeof VOCAB)[number];
type Step = {
  allowed: readonly Token[];
  raw: Partial<Record<Token, number>>;
};

const STEPS: readonly Step[] = [
  { allowed: ['{"'], raw: { Sure: 62, '{"': 34, urgent: 4 } },
  { allowed: ["priority"], raw: { priority: 88, urgent: 9, Sure: 3 } },
  { allowed: ['":"'], raw: { '":"': 91, '"}': 6, ',"': 3 } },
  { allowed: ["high", "low"], raw: { urgent: 55, high: 30, low: 10, Sure: 5 } },
  { allowed: ['"}'], raw: { '"}': 80, ',"': 20 } },
  { allowed: ["<end>"], raw: { "<end>": 70, Sure: 30 } },
];
const LIMIT = 3;

const share = (step: Step, token: Token) => step.raw[token] ?? 0;
const top = (tokens: readonly Token[], step: Step) =>
  tokens.reduce((a, b) => (share(step, b) > share(step, a) ? b : a));
const PICKS = STEPS.map(step => top(step.allowed, step));

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  .output { margin: 0 0 0.5rem; min-height: 3em; color: var(--text); overflow-wrap: anywhere; }
  .output b { font-weight: 600; }
  .readout { margin: 0 0 0.9rem; min-height: 4.5em; color: var(--text); }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.25rem; text-align: left; font-weight: 400; white-space: nowrap; overflow: hidden; border: 0; background: none; font-size: 0.75rem; }
  thead th { color: var(--muted); border-bottom: 1px solid var(--border); }
  .c-token { width: 6rem; }
  .c-raw { width: 4rem; text-align: right; }
  .c-state { width: 5rem; }
  .c-final { width: 4rem; text-align: right; }
  .track { display: block; height: 0.7rem; }
  .bar { display: block; height: 100%; background: var(--series-1); }
  tr.masked th, tr.masked td { color: var(--muted); }
  tr.masked th { text-decoration: line-through; }
  tr.picked th { color: var(--text); font-weight: 600; }
  @media (max-width: 30rem) { .c-bar { display: none; } .c-token { width: auto; } .readout { min-height: 7.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-move="1">next token</button>
    <button type="button" data-move="-1">back</button>
    <button type="button" data-move="0">reset</button>
    <label><input type="checkbox"> stop at ${LIMIT} tokens</label>
  </div>
  <p class="output">Reply so far: <b></b></p>
  <p class="readout" role="status"></p>
  <table>
    <thead><tr>
      <th class="c-token" scope="col">token</th>
      <th class="c-raw" scope="col">model</th>
      <th class="c-state" scope="col">grammar</th>
      <th class="c-bar" scope="col">after mask</th>
      <th class="c-final" scope="col"><span aria-label="after mask, percent">%</span></th>
    </tr></thead>
    <tbody>
      ${VOCAB.map(
        () =>
          `<tr><th class="c-token" scope="row"></th><td class="c-raw"></td><td class="c-state"></td><td class="c-bar"><span class="track"><span class="bar"></span></span></td><td class="c-final"></td></tr>`,
      ).join("")}
    </tbody>
  </table>`;

class TokenMask extends HTMLElement {
  #done = 0;
  #limited = false;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    root.querySelectorAll("tbody th").forEach((cell, i) => {
      cell.textContent = VOCAB[i]!;
    });
    for (const button of root.querySelectorAll("button")) {
      button.addEventListener("click", () => {
        if (button.getAttribute("aria-disabled") === "true") return;
        const move = Number(button.dataset["move"]);
        this.#done = move === 0 ? 0 : this.#done + move;
        this.#draw();
      });
    }
    const limit = root.querySelector("input")!;
    limit.addEventListener("change", () => {
      this.#limited = limit.checked;
      if (this.#limited) this.#done = Math.min(this.#done, LIMIT);
      this.#draw();
    });
    this.#draw();
  }

  #draw() {
    const root = this.shadowRoot!;
    const end = this.#limited ? LIMIT : STEPS.length;
    const over = this.#done >= end;
    const step = over ? undefined : STEPS[this.#done]!;
    const total =
      step?.allowed.reduce((sum, t) => sum + share(step, t), 0) ?? 0;

    root.querySelectorAll("tbody tr").forEach((row, i) => {
      const token = VOCAB[i]!;
      const open = step?.allowed.includes(token) ?? false;
      const after =
        step && open ? Math.round((share(step, token) / total) * 100) : 0;
      row.classList.toggle("masked", Boolean(step) && !open);
      row.classList.toggle("picked", token === PICKS[this.#done] && !over);
      row.querySelector(".c-raw")!.textContent = step
        ? `${share(step, token)}%`
        : "—";
      row.querySelector(".c-state")!.textContent = !step
        ? "—"
        : !open
          ? "masked"
          : token === PICKS[this.#done]
            ? "picked"
            : "allowed";
      row.querySelector<HTMLElement>(".bar")!.style.width = `${after}%`;
      row.querySelector(".c-final")!.textContent = step ? `${after}%` : "—";
    });

    const reply = PICKS.slice(0, this.#done)
      .filter(token => token !== "<end>")
      .join("");
    root.querySelector(".output b")!.textContent = reply || "(nothing yet)";
    root.querySelector(".readout")!.textContent = this.#message(step, total);

    const [next, back] = root.querySelectorAll("button");
    next!.setAttribute("aria-disabled", String(over));
    back!.setAttribute("aria-disabled", String(this.#done === 0));
  }

  #message(step: Step | undefined, total: number) {
    if (!step) {
      return this.#limited
        ? `The ${LIMIT}-token limit ended the reply. Every token was allowed, yet the text is not valid JSON.`
        : "The reply is complete and matches the schema. That says nothing about whether the priority is right.";
    }
    const pick = PICKS[this.#done]!;
    const favorite = top(VOCAB, step);
    const count = step.allowed.length;
    const choice =
      favorite === pick
        ? `The model's favorite, ${pick}, is allowed.`
        : `The model's favorite, ${favorite}, is masked, so ${pick} is picked at ${Math.round((share(step, pick) / total) * 100)}%.`;
    return `Step ${this.#done + 1} of ${STEPS.length}. The grammar allows ${count} of ${VOCAB.length} tokens. ${choice}`;
  }
}

customElements.define("gr-token-mask", TokenMask);
