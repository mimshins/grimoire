/**
 * <gr-agent-team> — one agent against a lead with workers, on a task of six
 * parts. The reader sets how the parts depend on each other and how many
 * workers run, and sees time, tokens and conflicts. A toy model with invented
 * costs; `scripts/experiments/multi-agent-systems.ts` prints the same numbers.
 * Authoring contract for interactive figures: docs/figures.md.
 */
const PARTS = 6;
const PART_MIN = 4;
const PART_K = 20;
const BRIEF_K = 8;
const PLAN_K = 4;
const REPORT_K = 3;
const SPAN = 28;
/** Pairs of parts that need the same choice. */
const LINKS: Record<string, number[][]> = {
  none: [],
  some: [
    [2, 3],
    [4, 5],
  ],
  chain: [
    [1, 2],
    [2, 3],
    [3, 4],
    [4, 5],
    [5, 6],
  ],
};

type Block = { from: number; length: number; text: string; kind: string };

function run(links: number[][], workers: number) {
  const each = PARTS / workers;
  const owner = (part: number) => Math.floor((part - 1) / each);
  // A part is redone if built apart from the one it copies, or if that one is redone.
  const redone: number[] = [];
  for (const [a, b] of links)
    if (owner(a) !== owner(b) || redone.includes(a)) redone.push(b);
  const merged = 1 + each * PART_MIN + 1;
  return {
    redone,
    each,
    time: merged + redone.length * PART_MIN,
    tokens:
      PLAN_K +
      workers * (BRIEF_K + REPORT_K) +
      PARTS * PART_K +
      redone.length * PART_K,
  };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.25rem; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .lanes { display: grid; gap: 3px; }
  .lane { display: grid; grid-template-columns: 6.5em minmax(0, 1fr); gap: 0.5rem; align-items: center; }
  .track { position: relative; height: 1.6rem; border-bottom: 1px solid var(--border); }
  .block { position: absolute; top: 0; bottom: 2px; box-sizing: border-box; overflow: hidden; text-align: center; white-space: nowrap; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); line-height: 1.4rem; font-size: 0.6875rem; }
  .block.part { border-color: var(--series-1); }
  .block.redo { border: 2px dashed var(--series-2); line-height: 1.25rem; }
  .idle { color: var(--muted); line-height: 1.5rem; }
  .lane.first { margin-bottom: 0.6rem; }
  .axis { display: flex; justify-content: space-between; color: var(--muted); margin-left: calc(6.5em + 0.5rem); }
  table { width: 100%; margin-top: 0.8rem; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.2rem 0.3rem; text-align: right; border-bottom: 1px solid var(--border); font-weight: 400; }
  th:first-child { text-align: left; }
  thead th { color: var(--muted); }
  td { color: var(--text); }
  .readout { margin: 0.8rem 0 0; min-height: 7.5em; color: var(--text); }
  @media (max-width: 34rem) { .lane { grid-template-columns: 5.8em minmax(0, 1fr); } .axis { margin-left: calc(5.8em + 0.5rem); } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>parts that depend on each other<select name="links">
      <option value="none">none</option>
      <option value="some" selected>two pairs</option>
      <option value="chain">each on the one before</option>
    </select></label>
    <label>workers<select name="workers">
      <option value="2">2</option>
      <option value="3" selected>3</option>
      <option value="6">6</option>
    </select></label>
  </div>
  <div class="lanes" role="img"></div>
  <div class="axis" aria-hidden="true"><span>0 min</span><span>14</span><span>28 min</span></div>
  <table>
    <thead><tr><th scope="col">design</th><th scope="col">time</th><th scope="col">tokens</th><th scope="col">redone</th></tr></thead>
    <tbody></tbody>
  </table>
  <p class="readout" role="status"></p>`;

const block = ({ from, length, text, kind }: Block) =>
  `<span class="block ${kind}" style="left: ${(from / SPAN) * 100}%; width: ${(length / SPAN) * 100}%">${text}</span>`;

const lane = (name: string, blocks: Block[], extra = "") =>
  `<div class="lane ${extra}"><span>${name}</span><div class="track">${blocks.length ? blocks.map(block).join("") : '<span class="idle">not used</span>'}</div></div>`;

const part = (number: number, from: number): Block => ({
  from,
  length: PART_MIN,
  text: `P${number}`,
  kind: "part",
});

class AgentTeam extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const links = root.querySelector("select")!;
    const asked = this.getAttribute("links") ?? "";
    if (Object.hasOwn(LINKS, asked)) links.value = asked;
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const [links, workers] = root.querySelectorAll("select");
    const count = Number(workers.value);
    const team = run(LINKS[links.value], count);
    const alone = { time: PARTS * PART_MIN, tokens: PARTS * PART_K };
    const merged = 1 + team.each * PART_MIN;

    const lead: Block[] = [
      { from: 0, length: 1, text: "", kind: "" },
      { from: merged, length: 1, text: "", kind: "" },
      ...team.redone.map((b, i) => ({
        from: merged + 1 + i * PART_MIN,
        length: PART_MIN,
        text: `!P${b}`,
        kind: "redo",
      })),
    ];
    const rows = Array.from({ length: PARTS }, (_, w) =>
      lane(
        `worker ${w + 1}`,
        w < count
          ? Array.from({ length: team.each }, (__, i) =>
              part(w * team.each + i + 1, 1 + i * PART_MIN),
            )
          : [],
      ),
    );
    const lanes = root.querySelector(".lanes")!;
    lanes.innerHTML =
      lane(
        "one agent",
        Array.from({ length: PARTS }, (__, i) => part(i + 1, i * PART_MIN)),
        "first",
      ) +
      lane("lead", lead) +
      rows.join("");
    lanes.setAttribute(
      "aria-label",
      `Timeline: one agent takes ${alone.time} minutes, a lead with ${count} workers takes ${team.time} minutes.`,
    );
    root.querySelector("tbody")!.innerHTML =
      `<tr><th scope="row">one agent</th><td>${alone.time} min</td><td>${alone.tokens}k</td><td>0</td></tr>` +
      `<tr><th scope="row">lead + ${count}</th><td>${team.time} min</td><td>${team.tokens}k</td><td>${team.redone.length}</td></tr>`;

    const pace =
      team.time < alone.time
        ? `${alone.time - team.time} minutes sooner than`
        : team.time > alone.time
          ? `${team.time - alone.time} minutes later than`
          : "at the same time as";
    const clash = team.redone.length
      ? `A dependency was split between workers, so the lead redoes ${team.redone.map(b => `P${b}`).join(", ")}.`
      : "No dependent parts were split between workers, so nothing is redone.";
    root.querySelector(".readout")!.textContent =
      `The team finishes ${pace} one agent and uses ${(team.tokens / alone.tokens).toFixed(1)} times its tokens. ${clash}`;
  }
}

customElements.define("gr-agent-team", AgentTeam);
