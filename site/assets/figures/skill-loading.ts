/**
 * <gr-skill-loading> — pick a request and see which skill descriptions match,
 * what each match loads, and how many tokens that puts in context. The matches
 * are a hand-written table, not a model's output: a real model judges by
 * meaning and can answer differently on each run.
 *
 * Authoring contract for interactive figures: docs/figures.md. Both versions of
 * every description share one grid cell, so switching them moves nothing.
 */
type Skill = {
  name: string;
  vague: string;
  sharp: string;
  body: number;
  file?: { name: string; tokens: number };
};

const SKILLS: Skill[] = [
  {
    name: "release-notes",
    vague: "Helps with releases.",
    sharp:
      "Writes release notes from merged changes. Use when someone asks what changed or what is new for users.",
    body: 900,
  },
  {
    name: "pdf-forms",
    vague: "Fills PDF forms.",
    sharp:
      "Fills and checks PDF forms. Use when the task involves a PDF with fields to complete.",
    body: 1500,
    file: { name: "FORMS.md", tokens: 2500 },
  },
  {
    name: "csv-cleanup",
    vague: "Works with data and tables.",
    sharp:
      "Repairs broken CSV files: encodings, bad rows, dates. Not for charts, spreadsheets or databases.",
    body: 1200,
  },
  {
    name: "incident-review",
    vague: "For incidents.",
    sharp:
      "Drafts a post-incident review from a timeline. Use after an outage is over.",
    body: 1800,
  },
  {
    name: "db-migration",
    vague: "Database best practices.",
    sharp:
      "Plans schema changes without downtime. Use when adding, renaming or dropping a column or table.",
    body: 2000,
    file: { name: "LOCKS.md", tokens: 3000 },
  },
];

/** Tokens one listed name and description takes, by description style. */
const LISTED = { vague: 20, sharp: 80 };

const REQUESTS = [
  {
    text: "Fill in this PDF order form",
    need: ["pdf-forms"],
    vague: ["pdf-forms"],
  },
  {
    text: "Tell users what is new since Friday",
    need: ["release-notes"],
    vague: [],
  },
  {
    text: "Add a chart to this spreadsheet",
    need: [],
    vague: ["csv-cleanup"],
  },
  {
    text: "Add a required column to the orders table",
    need: ["db-migration"],
    vague: ["csv-cleanup"],
  },
  { text: "Rename this local variable", need: [], vague: [] },
];

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const cost = (skill: Skill) => skill.body + (skill.file?.tokens ?? 0);
const UP_FRONT = sum(SKILLS.map(cost));
const format = (n: number) => n.toLocaleString("en-US");

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; cursor: pointer; max-width: 100%; }
  select { max-width: 100%; }
  input { accent-color: var(--accent); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  ul { list-style: none; margin: 0 0 1rem; padding: 0; display: grid; gap: 0.4rem; }
  li { border: 1px solid var(--border); padding: 0.4rem 0.6rem; }
  li.on { border: 1px solid var(--text); box-shadow: inset 4px 0 0 var(--accent); }
  .name { color: var(--text); font-weight: 600; }
  .desc { display: grid; }
  .desc span { grid-area: 1 / 1; }
  .desc span[hidden] { display: block; visibility: hidden; }
  .state { display: block; min-height: 3em; color: var(--muted); }
  li.on .state { color: var(--text); }
  .meter { display: grid; grid-template-columns: minmax(0, 8rem) minmax(0, 1fr) 4rem; gap: 0.6rem; align-items: center; font-variant-numeric: tabular-nums; }
  .meter i { display: block; height: 8px; background: var(--surface-2); }
  .meter b { display: block; height: 8px; background: var(--series-1); }
  .meter output { text-align: right; color: var(--text); }
  .readout { margin: 0.9rem 0 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>Request <select>${REQUESTS.map((r, i) => `<option value="${i}">${r.text}</option>`).join("")}</select></label>
    <label><input type="checkbox"> detailed descriptions</label>
  </div>
  <ul aria-label="Installed skills">${SKILLS.map(
    s =>
      `<li><span class="name">${s.name}</span><span class="desc"><span data-v="vague">${s.vague}</span><span data-v="sharp" hidden>${s.sharp}</span></span><span class="state"></span></li>`,
  ).join("")}</ul>
  <div class="meter"><span>With skills</span><i><b></b></i><output></output></div>
  <div class="meter"><span>All in the prompt</span><i><b></b></i><output></output></div>
  <p class="readout" role="status"></p>`;

class SkillLoading extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const request = REQUESTS[Number(root.querySelector("select")!.value)];
    const sharp = root.querySelector("input")!.checked;
    const style = sharp ? "sharp" : "vague";
    const matched = sharp ? request.need : request.vague;

    root.querySelectorAll("li").forEach((row, i) => {
      const skill = SKILLS[i];
      const on = matched.includes(skill.name);
      row.classList.toggle("on", on);
      row.querySelectorAll<HTMLElement>("[data-v]").forEach(span => {
        span.hidden = span.dataset.v !== style;
      });
      const file = skill.file
        ? ` + ${skill.file.name} ${format(skill.file.tokens)}`
        : "";
      row.querySelector(".state")!.textContent = on
        ? `LOADED: listing ${LISTED[style]} + SKILL.md ${format(skill.body)}${file}`
        : `listed only: ${LISTED[style]} tokens`;
    });

    const listing = SKILLS.length * LISTED[style];
    const loaded = sum(SKILLS.filter(s => matched.includes(s.name)).map(cost));
    const bars = root.querySelectorAll("b");
    const outputs = root.querySelectorAll("output");
    [listing + loaded, UP_FRONT].forEach((tokens, i) => {
      bars[i].style.width = `${(tokens / UP_FRONT) * 100}%`;
      outputs[i].textContent = format(tokens);
    });

    const missed = request.need.filter(name => !matched.includes(name));
    const extra = matched.filter(name => !request.need.includes(name));
    const verdict = [
      missed.length ? `Missed: ${missed.join(", ")} was needed.` : "",
      extra.length ? `False trigger: ${extra.join(", ")} was not needed.` : "",
    ].join(" ");
    root.querySelector(".readout")!.textContent =
      `${matched.length ? `Matched ${matched.join(", ")}.` : "No description matched."} ` +
      `${verdict.trim() || "This is the right choice for the request."} ` +
      `Context holds ${format(listing + loaded)} skill tokens, against ${format(UP_FRONT)} with everything in the prompt.`;
  }
}

customElements.define("gr-skill-loading", SkillLoading);
