// A toy two-hop question: word-overlap passage search beside a walk on the graph
// that a model would extract from the same passages.
type Mode = "clean" | "duplicate" | "merge";
type Edge = { from: string; to: string; label: string };

const QUESTION = ["team", "owns", "service", "writes", "ledger", "database"];
const PASSAGES = [
  "Invoicer, our invoicing app, writes each charge to the ledger database.",
  "Falcon owns the invoicing app and is on call for it.",
  "The ledger database runs on the finance cluster.",
  "The reporting team owns the dashboard that reads the ledger database.",
  "Otter team owns the Invoicer sandbox service.",
];
const TOP = 3;

// name, centre x, centre y
const NODES: Record<string, [string, number, number]> = {
  ledger: ["ledger DB", 170, 122],
  invoicer: ["Invoicer", 62, 62],
  dashboard: ["dashboard", 278, 62],
  cluster: ["cluster", 170, 184],
  falcon: ["Falcon", 62, 16],
  reporting: ["Reporting", 278, 16],
  sandbox: ["sandbox", 62, 176],
  otter: ["Otter", 62, 224],
  app: ["invoicing app", 170, 46],
};

const BASE: Edge[] = [
  { from: "invoicer", to: "ledger", label: "writes to" },
  { from: "dashboard", to: "ledger", label: "reads" },
  { from: "ledger", to: "cluster", label: "runs on" },
  { from: "reporting", to: "dashboard", label: "owns" },
];

const EDGES: Record<Mode, Edge[]> = {
  clean: [
    ...BASE,
    { from: "falcon", to: "invoicer", label: "owns" },
    { from: "otter", to: "sandbox", label: "owns" },
  ],
  duplicate: [
    ...BASE,
    { from: "falcon", to: "app", label: "owns" },
    { from: "otter", to: "sandbox", label: "owns" },
  ],
  merge: [
    ...BASE,
    { from: "falcon", to: "invoicer", label: "owns" },
    { from: "otter", to: "invoicer", label: "owns" },
  ],
};

const score = (text: string) => {
  const words = new Set(text.toLowerCase().match(/[a-z]+/g));
  return QUESTION.filter(w => words.has(w)).length;
};

const RANKED = PASSAGES.map((text, i) => ({
  text,
  i,
  s: score(text),
})).toSorted((a, b) => b.s - a.s || a.i - b.i);

const style = `
:host { display: block; font-family: var(--font-mono); font-size: 0.8125rem; color: var(--text); }
.bar { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-bottom: 0.75rem; }
button { font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border-strong); padding: 0.375rem 0.625rem; cursor: pointer; }
button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
button[aria-disabled="true"] { color: var(--text-2); border-style: dashed; cursor: default; }
p { margin: 0 0 0.5rem; }
.cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr)); gap: 1rem; }
h4 { font: inherit; text-transform: uppercase; letter-spacing: 0.06em; margin: 0 0 0.5rem; }
ol { list-style: none; margin: 0; padding: 0; }
li { border: 1px solid var(--border-strong); padding: 0.25rem 0.5rem; margin-bottom: 0.25rem; }
li.sent { border-left: 4px solid var(--series-1); }
li.out { border-style: dashed; color: var(--text-2); }
svg { display: block; width: 100%; max-width: 24rem; height: auto; margin: 0 auto 0.5rem; }
line { stroke: var(--border-strong); stroke-width: 1; }
line.walked { stroke: var(--series-1); stroke-width: 4; }
rect { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1; }
rect.seen { stroke: var(--series-1); stroke-width: 2; }
rect.here { stroke: var(--series-2); stroke-width: 4; }
text { fill: var(--text); font-size: 11px; text-anchor: middle; dominant-baseline: middle; }
text.edge { fill: var(--text-2); font-size: 9px; }
.hops { display: grid; grid-template-rows: repeat(3, 2.25rem); gap: 0.25rem; }
.hops button { text-align: left; white-space: nowrap; overflow: hidden; }
[role="status"] { min-height: 9em; margin-top: 0.75rem; border-top: 1px solid var(--border-strong); padding-top: 0.5rem; line-height: 1.5; }
@media print { .bar, .hops { display: none; } }
`;

class GraphWalk extends HTMLElement {
  private mode: Mode = "clean";
  private path = ["ledger"];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    const start = this.getAttribute("mode");
    if (start && Object.hasOwn(EDGES, start)) this.mode = start as Mode;
    root.innerHTML = `<style>${style}</style>
<div class="bar">
  <label>Extraction <select>
    <option value="clean">correct</option>
    <option value="duplicate">duplicate node</option>
    <option value="merge">wrong merge</option>
  </select></label>
  <button type="button" data-act="back">Step back</button>
  <button type="button" data-act="reset">Restart walk</button>
</div>
<p>Question: which team owns the service that writes to the ledger database?</p>
<div class="cols">
  <section>
    <h4>Passage search, top ${TOP}</h4>
    <ol>${RANKED.map(
      (p, rank) =>
        `<li class="${rank < TOP ? "sent" : "out"}">${rank < TOP ? "SENT" : "LEFT OUT"} · ${p.s} shared — ${p.text}</li>`,
    ).join("")}</ol>
  </section>
  <section>
    <h4>Graph walk</h4>
    <svg viewBox="0 0 340 242" role="img" aria-label="The extracted graph. The buttons below list the links of the current node."></svg>
    <div class="hops">${'<button type="button" data-act="hop"></button>'.repeat(3)}</div>
  </section>
</div>
<div role="status"></div>`;
    const select = root.querySelector("select")!;
    select.value = this.mode;
    select.addEventListener("change", () => {
      this.mode = select.value as Mode;
      this.path = ["ledger"];
      this.draw();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const act = button.dataset.act;
      if (act === "reset") this.path = ["ledger"];
      else if (act === "back") this.path.pop();
      else this.path.push(button.dataset.to!);
      this.draw();
    });
    this.draw();
  }

  private draw() {
    const root = this.shadowRoot!;
    const edges = EDGES[this.mode];
    const here = this.path[this.path.length - 1]!;
    const walked = new Set(
      this.path.slice(1).map((n, i) => [n, this.path[i]!].toSorted().join()),
    );
    const used = new Set(edges.flatMap(e => [e.from, e.to]));
    const lines = edges.map(e => {
      const [, x1, y1] = NODES[e.from]!;
      const [, x2, y2] = NODES[e.to]!;
      const cls = walked.has([e.from, e.to].toSorted().join()) ? "walked" : "";
      // Every slanted line falls toward its target, so the side it leads to is
      // clear above the line: move the label there by half its width.
      const shift =
        x1 === x2 ? 24 : Math.sign(x2 - x1) * (6 + e.label.length * 2.7);
      return `<line class="${cls}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/><text class="edge" x="${(x1 + x2) / 2 + shift}" y="${(y1 + y2) / 2 - (x1 === x2 ? 0 : 7)}">${e.label}</text>`;
    });
    const boxes = [...used].map(id => {
      const [name, x, y] = NODES[id]!;
      const cls = id === here ? "here" : this.path.includes(id) ? "seen" : "";
      return `<rect class="${cls}" x="${x - 46}" y="${y - 12}" width="92" height="24"/><text x="${x}" y="${y}">${name}</text>`;
    });
    root.querySelector("svg")!.innerHTML = lines.join("") + boxes.join("");

    const links = edges.filter(e => e.from === here || e.to === here);
    root
      .querySelectorAll<HTMLButtonElement>(".hops button")
      .forEach((button, i) => {
        const e = links[i];
        button.style.visibility = e ? "visible" : "hidden";
        if (!e) return;
        const out = e.from === here;
        const to = out ? e.to : e.from;
        button.dataset.to = to;
        button.textContent = out
          ? `→ ${e.label} → ${NODES[to]![0]}`
          : `← ${e.label} ← ${NODES[to]![0]}`;
      });
    for (const act of ["back", "reset"]) {
      root
        .querySelector(`[data-act="${act}"]`)!
        .setAttribute("aria-disabled", String(this.path.length === 1));
    }
    root.querySelector('[role="status"]')!.textContent = this.message(here);
  }

  private message(here: string) {
    const names = this.path.map(n => NODES[n]![0]);
    const trail = (names.length > 4 ? ["…", ...names.slice(-4)] : names).join(
      " · ",
    );
    const via = this.path.includes("invoicer");
    let note = "Follow a link from the outlined node.";
    if (this.path.length === 1) {
      note =
        "The walk starts at the node that the question names. Choose a link.";
    } else if (here === "falcon" && via) {
      note =
        "Correct: Falcon owns Invoicer, and Invoicer writes to the ledger database.";
    } else if (here === "otter" && via) {
      note =
        "Wrong answer: Otter owns only a sandbox. The merge put that edge on the real Invoicer.";
    } else if (here === "reporting") {
      note =
        "Wrong path: the dashboard only reads the database. The question asks who writes.";
    } else if (here === "invoicer" && this.mode === "duplicate") {
      note =
        "Dead end: Invoicer has no owner. The owner hangs on a second node, “invoicing app”, that nothing connects.";
    } else if (here === "invoicer" && this.mode === "merge") {
      note =
        "Invoicer now has two owners, and the graph cannot say which one is real.";
    }
    return `Path: ${trail}. ${note}`;
  }
}

customElements.define("gr-graph-walk", GraphWalk);
