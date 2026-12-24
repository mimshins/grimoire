/**
 * <gr-bpe-merges> — learn byte-pair encoding merges one at a time on a toy
 * corpus, and watch a word from outside the corpus split with the merges learned
 * so far. Each box is one symbol, so the split is readable without color. A
 * symbol built by the last merge gets a heavier outline.
 *
 * The corpus matches scripts/experiments/tokens.ts.
 * Authoring contract for interactive figures: docs/figures.md.
 */
const CORPUS: [word: string, count: number][] = [
  ["sing", 5],
  ["ring", 4],
  ["rings", 2],
  ["king", 3],
  ["kind", 2],
];
const NEW_WORDS = ["kings", "wing", "bring", "sink"];
const STEPS = 6;
const SHOWN_PAIRS = 4;

type Pair = [string, string];

function merge(symbols: string[], [a, b]: Pair): string[] {
  const out: string[] = [];
  for (let i = 0; i < symbols.length; i++) {
    if (symbols[i] === a && symbols[i + 1] === b) {
      out.push(a + b);
      i++;
    } else out.push(symbols[i]);
  }
  return out;
}

/** Pair counts in first-seen order, so a stable sort breaks ties by it. */
function countPairs(words: string[][]) {
  const counts = new Map<string, { pair: Pair; count: number }>();
  words.forEach((symbols, w) => {
    for (let i = 0; i + 1 < symbols.length; i++) {
      const pair: Pair = [symbols[i], symbols[i + 1]];
      const key = pair.join(" ");
      const entry = counts.get(key) ?? { pair, count: 0 };
      entry.count += CORPUS[w][1];
      counts.set(key, entry);
    }
  });
  return [...counts.values()].toSorted((a, b) => b.count - a.count);
}

/** The corpus after 0 to STEPS merges, computed once: the input never changes. */
const STATES = (() => {
  const states = [
    { words: CORPUS.map(([word]) => [...word]), merges: [] as Pair[] },
  ];
  for (let i = 0; i < STEPS; i++) {
    const { words, merges } = states[i];
    const best = countPairs(words)[0].pair;
    states.push({
      words: words.map(symbols => merge(symbols, best)),
      merges: [...merges, best],
    });
  }
  return states;
})();

const boxes = (symbols: string[], fresh: string) =>
  symbols
    .map(s => `<span class="sym${s === fresh ? " new" : ""}">${s}</span>`)
    .join("");

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  .readout { margin: 0 0 1rem; min-height: 6em; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1.25rem 1.5rem; }
  h4 { margin: 0 0 0.4rem; font: 600 0.6875rem var(--font-mono); letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
  ol, ul { list-style: none; margin: 0; padding: 0; font-variant-numeric: tabular-nums; }
  li { height: 1.9rem; display: flex; align-items: center; gap: 0.25rem; white-space: nowrap; }
  .count { width: 2.5rem; flex: none; color: var(--muted); }
  .sym { min-width: 1.5rem; box-sizing: border-box; padding: 0 0.3rem; text-align: center; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); line-height: 1.5rem; }
  .sym.new { border: 2px solid var(--accent); line-height: calc(1.5rem - 2px); }
  .best { color: var(--text); font-weight: 600; }
  .word { grid-column: 1 / -1; border-top: 1px solid var(--border); padding-top: 0.8rem; }
  .word div { display: flex; gap: 0.25rem; align-items: center; height: 1.9rem; }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="next">merge the top pair</button>
    <button type="button" data-action="back">undo</button>
    <button type="button" data-action="reset">reset</button>
    <label>new word <select>${NEW_WORDS.map(word => `<option>${word}</option>`).join("")}</select></label>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <div><h4>corpus, with word counts</h4><ul class="corpus"></ul></div>
    <div><h4>most frequent pairs</h4><ol class="pairs"></ol></div>
    <div><h4>merges learned, in order</h4><ol class="merges"></ol></div>
    <div class="word"><h4>the new word, split with those merges</h4><div></div></div>
  </div>`;

class BpeMerges extends HTMLElement {
  declare step: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.step = 0;
    root.querySelector("select")!.addEventListener("change", () => {
      this.render();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const { action } = button.dataset;
      this.step =
        action === "reset" ? 0 : this.step + (action === "next" ? 1 : -1);
      this.render();
    });
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const { words, merges } = STATES[this.step];
    const last = merges.at(-1);
    const fresh = last ? last.join("") : "";
    const chosen = root.querySelector("select")!.value;
    const split = merges.reduce(merge, [...chosen]);
    const symbols = words.reduce(
      (sum, word, i) => sum + word.length * CORPUS[i][1],
      0,
    );
    const ranked = countPairs(words);
    const tied = ranked[1]?.count === ranked[0].count;

    const learned = last
      ? `Merge ${this.step} joined ${last[0]} and ${last[1]} into ${fresh}.`
      : "No merges yet, so every symbol is one character.";
    const next =
      this.step === STEPS
        ? "The toy stops after six merges."
        : tied
          ? "Pairs tie for first place, so the one seen first wins."
          : "";
    root.querySelector(".readout")!.textContent =
      `${learned} The corpus is now ${symbols} symbols long, and ${chosen} splits into ${split.length}. ${next}`;

    root.querySelector(".corpus")!.innerHTML = words
      .map(
        (word, i) =>
          `<li><span class="count">${CORPUS[i][1]}×</span>${boxes(word, fresh)}</li>`,
      )
      .join("");
    root.querySelector(".pairs")!.innerHTML = Array.from(
      { length: SHOWN_PAIRS },
      (_, i) => {
        const entry = ranked[i];
        if (!entry) return "<li></li>";
        const top = i === 0 && this.step < STEPS;
        return `<li class="${top ? "best" : ""}"><span class="count">${entry.count}</span>${entry.pair.join(" + ")}${top ? " ← next" : ""}</li>`;
      },
    ).join("");
    root.querySelector(".merges")!.innerHTML = Array.from(
      { length: STEPS },
      (_, i) => {
        const pair = merges[i];
        const text = pair ? `${pair.join(" + ")} → ${pair.join("")}` : "—";
        return `<li><span class="count">${i + 1}.</span>${text}</li>`;
      },
    ).join("");
    root.querySelector(".word div")!.innerHTML = boxes(split, fresh);

    const disabled = {
      next: this.step === STEPS,
      back: this.step === 0,
      reset: this.step === 0,
    };
    for (const [action, off] of Object.entries(disabled)) {
      root
        .querySelector(`[data-action="${action}"]`)!
        .setAttribute("aria-disabled", String(off));
    }
  }
}

customElements.define("gr-bpe-merges", BpeMerges);
