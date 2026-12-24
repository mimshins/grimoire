type Part = {
  id: string;
  name: string;
  text: string;
};

type Question = {
  ask: string;
  /** The part that states the answer. */
  stated: string;
  /** A part that only suggests it. */
  hinted?: string;
};

const PARTS: Part[] = [
  {
    id: "role",
    name: "Role and task",
    text: "You sort support tickets for a billing software team.",
  },
  {
    id: "context",
    name: "Context",
    text: "Your label picks the queue. Urgent tickets page an engineer.",
  },
  {
    id: "rules",
    name: "Rules",
    text: "Urgent means a customer cannot pay or log in. A late invoice is not.",
  },
  {
    id: "examples",
    name: "Examples",
    text: "“Card declined at checkout” → urgent. “Change my logo” → normal.",
  },
  {
    id: "format",
    name: "Output format",
    text: "Reply with the label only, as one word.",
  },
  {
    id: "unsure",
    name: "If unsure",
    text: "If the ticket lacks the facts to decide, reply unsure.",
  },
];

const QUESTIONS: Question[] = [
  { ask: "What is my job?", stated: "role" },
  { ask: "What happens to my answer?", stated: "context" },
  { ask: "What counts as urgent?", stated: "rules", hinted: "examples" },
  { ask: "What does a typical case look like?", stated: "examples" },
  { ask: "What shape is the reply?", stated: "format", hinted: "examples" },
  { ask: "What if I cannot tell?", stated: "unsure" },
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 0; cursor: pointer; }
  button::before { content: "[ ] "; white-space: pre; }
  button[aria-pressed="true"] { border-color: var(--accent); }
  button[aria-pressed="true"]::before { content: "[x] "; }
  button:hover { border-color: var(--accent); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  h4 { margin: 0 0 0.35rem; font: 600 0.75rem var(--font-mono); color: var(--text); }
  ul { list-style: none; margin: 0 0 1.1rem; padding: 0; }
  li { display: grid; grid-template-columns: 9rem minmax(0, 1fr); gap: 0 0.75rem; padding: 0.3rem 0; border-bottom: 1px solid var(--border); }
  .stack { display: grid; }
  .stack > span { grid-area: 1 / 1; visibility: hidden; }
  .stack > span.on { visibility: visible; }
  .text > .on:first-child { color: var(--text); }
  b { color: var(--text); font-weight: 600; }
  .readout { margin: 0; min-height: 6em; color: var(--text); }
  @media (max-width: 30rem) { li { grid-template-columns: minmax(0, 1fr); } }
  @media print { .controls { display: none; } }
`);

const nameOf = (id: string) => PARTS.find(part => part.id === id)!.name;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Parts of the prompt">
    ${PARTS.map(p => `<button type="button" data-part="${p.id}">${p.name}</button>`).join("")}
  </div>
  <h4>The prompt</h4>
  <ul>${PARTS.map(p => `<li><span>${p.name}</span><span class="stack text"><span>${p.text}</span><span>(not written)</span></span></li>`).join("")}</ul>
  <h4>What the reader of this prompt needs to know</h4>
  <ul>${QUESTIONS.map(
    q =>
      `<li><span>${q.ask}</span><span class="stack">
        <span><b>stated</b> by ${nameOf(q.stated)}</span>
        <span><b>hinted</b> only${q.hinted ? `, by ${nameOf(q.hinted)}` : ""}</span>
        <span><b>open</b>: the reader must guess</span>
      </span></li>`,
  ).join("")}</ul>
  <p class="readout" role="status"></p>`;

class PromptParts extends HTMLElement {
  declare on: Set<string>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.on = new Set(["role"]);

    root.addEventListener("click", event => {
      const id = (event.target as Element).closest("button")?.dataset.part;
      if (!id) return;
      const added = !this.on.delete(id);
      if (added) this.on.add(id);
      this.render(`${added ? "Added" : "Removed"} ${nameOf(id)}.`);
    });
    this.render("Only the role and task are written.");
  }

  render(change: string) {
    const root = this.shadowRoot!;
    for (const button of root.querySelectorAll("button")) {
      button.setAttribute(
        "aria-pressed",
        String(this.on.has(button.dataset.part!)),
      );
    }
    // 0 stated, 1 hinted, 2 open: the order of the variants in each answer.
    const states = QUESTIONS.map(({ stated, hinted }) =>
      this.on.has(stated) ? 0 : hinted && this.on.has(hinted) ? 1 : 2,
    );
    const count = [0, 0, 0];
    for (const state of states) count[state]++;

    // Every stack in page order: the prompt lines, then the answers.
    const shown = [...PARTS.map(p => (this.on.has(p.id) ? 0 : 1)), ...states];
    root.querySelectorAll(".stack").forEach((stack, i) => {
      [...stack.children].forEach((child, variant) =>
        child.classList.toggle("on", variant === shown[i]),
      );
    });

    root.querySelector(".readout")!.textContent =
      `${change} Of the ${QUESTIONS.length} questions, the count stated is ` +
      `${count[0]}, only hinted ${count[1]}, and left to guess ${count[2]}.`;
  }
}

customElements.define("gr-prompt-parts", PromptParts);
