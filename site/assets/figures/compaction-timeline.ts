/**
 * <gr-compaction-timeline> — one toy session, compacted in one of four ways.
 * The reader places a fact early in the session and sees whether the next
 * request still holds it. State is shown in words and border style, not in
 * color alone.
 *
 * No attributes. Authoring contract: docs/figures.md.
 */

/** Sizes in thousands of tokens, the same givens as the entry's worked example. */
const ROWS = [
  { name: "System prompt, tools, rules file", size: 20 },
  { name: "Your first message", size: 1 },
  { name: "Old tool results (files read)", size: 90 },
  { name: "Old replies and tool calls", size: 39 },
  { name: "Last few turns", size: 10 },
];

type State = "kept" | "dropped" | "cleared" | "replaced" | "left behind";

/** `after` is the state of each row in ROWS. `added` is the new summary or note. */
const STRATEGIES: Record<
  string,
  { name: string; after: State[]; added?: { name: string; size: number } }
> = {
  keep: {
    name: "keep everything",
    after: ["kept", "kept", "kept", "kept", "kept"],
  },
  drop: {
    name: "drop old turns",
    after: ["kept", "dropped", "dropped", "dropped", "kept"],
  },
  clear: {
    name: "clear tool results",
    after: ["kept", "kept", "cleared", "kept", "kept"],
  },
  summarize: {
    name: "summarize",
    after: ["kept", "replaced", "replaced", "replaced", "replaced"],
    added: { name: "Summary of the session", size: 4 },
  },
  handoff: {
    name: "handoff note, new session",
    after: ["kept", "left behind", "left behind", "left behind", "left behind"],
    added: { name: "Handoff note", size: 2 },
  },
};

/** `row` is the index in ROWS where the fact first appears. */
const FACTS: Record<string, { name: string; row: number }> = {
  message: { name: "a rule in your first message", row: 1 },
  result: { name: "a detail in an early tool result", row: 2 },
  rules: { name: "a rule in the rules file", row: 0 },
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 0.6rem 1.25rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.2rem; align-content: start; }
  select { min-width: 0; max-width: 100%; }
  select[aria-disabled="true"] { opacity: 0.5; }
  .readout { margin: 0 0 0.9rem; min-height: 12em; color: var(--text); }
  @media (min-width: 40rem) { .readout { min-height: 6em; } }
  ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
  li { box-sizing: border-box; display: grid; grid-template-columns: 1.6rem minmax(0, 1fr); align-content: center; height: 4.2rem; padding: 0.2rem 0.5rem; border: 1px solid var(--border-strong); overflow: hidden; color: var(--text); font-variant-numeric: tabular-nums; }
  li span:first-child { grid-row: span 2; align-self: center; font-size: 1rem; }
  li.gone { border-style: dashed; border-color: var(--border); color: var(--muted); }
  li.fact { border: 3px solid var(--accent); padding: calc(0.2rem - 2px) calc(0.5rem - 2px); }
  li.fact.gone { border-style: dashed; }
  .state { color: var(--text-2); }
  @media print { .controls { display: none; } }
`);

const options = (entries: [string, string][]) =>
  entries
    .map(([value, name]) => `<option value="${value}">${name}</option>`)
    .join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>what happens near the limit <select name="strategy">${options(
      Object.entries(STRATEGIES).map(([key, s]) => [key, s.name]),
    )}</select></label>
    <label>the fact you care about <select name="fact">${options(
      Object.entries(FACTS).map(([key, f]) => [key, f.name]),
    )}</select></label>
    <label>the summary writer <select name="writer">${options([
      ["misses", "leaves the fact out"],
      ["copies", "copies the fact"],
    ])}</select></label>
  </div>
  <p class="readout" role="status"></p>
  <ol aria-label="The session, oldest first"></ol>`;

class CompactionTimeline extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    root.addEventListener("input", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const select = (name: string) =>
      root.querySelector<HTMLSelectElement>(`[name="${name}"]`)!;
    const strategy = STRATEGIES[select("strategy").value];
    const fact = FACTS[select("fact").value];
    const writer = select("writer");
    // The writer matters only when a model writes new text about a lost fact.
    const rewrites = Boolean(strategy.added) && fact.row > 0;
    writer.setAttribute("aria-disabled", String(!rewrites));
    const copied = rewrites && writer.value === "copies";

    const state = strategy.after[fact.row];
    const original = state === "kept";

    const row = (mark: string, name: string, detail: string, classes: string) =>
      `<li class="${classes}"><span aria-hidden="true">${mark}</span><span>${name}</span><span class="state">${detail}</span></li>`;

    const rows = ROWS.map(({ name, size }, i) => {
      const after = strategy.after[i];
      const holds = i === fact.row;
      const classes = [after === "kept" ? "" : "gone", holds ? "fact" : ""];
      return row(
        holds ? "★" : "",
        name,
        `${size}k tokens: ${after}${holds ? ", holds the fact" : ""}`,
        classes.join(" ").trim(),
      );
    });
    const added = strategy.added;
    rows.push(
      added
        ? row(
            copied ? "★" : "",
            added.name,
            `${added.size}k tokens: new${copied ? ", holds a copy of the fact" : ""}`,
            copied ? "fact" : "",
          )
        : row("", "Summary or note", "not written", "gone"),
    );
    root.querySelector("ol")!.innerHTML = rows.join("");

    const size =
      ROWS.reduce(
        (sum, r, i) => sum + (strategy.after[i] === "kept" ? r.size : 0),
        0,
      ) + (added?.size ?? 0);
    const reused = strategy.after.every(s => s === "kept") ? size : 20;

    let verdict: string;
    if (original) {
      verdict =
        fact.row === 0
          ? "The fact survives, because the rules file sits in the fixed part that every request loads."
          : size === 160
            ? "The fact is still in context, but the session keeps growing toward the window limit."
            : "The fact survives word for word, because this choice leaves that part alone.";
    } else if (copied) {
      verdict =
        "The fact survives as the writer's copy, so it is only as exact as that copy.";
    } else if (fact.row === 2) {
      verdict =
        state === "cleared"
          ? "The detail is out of context. The tool call is still visible, so the agent can run it again if the source has not changed."
          : "The detail is out of context. The agent can read the file again only if it still knows which file to read.";
    } else {
      verdict =
        "The rule is gone. Nothing on disk holds it, so the agent cannot look it up.";
    }
    root.querySelector(".readout")!.textContent =
      `${verdict} Next request: ${size}k tokens, of which ${reused}k can come from the cache.`;
  }
}

customElements.define("gr-compaction-timeline", CompactionTimeline);
