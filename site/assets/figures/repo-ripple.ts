/**
 * <gr-repo-ripple> — change one package in a small dependency graph and compare
 * what the change costs in one repository and in many. The graph and the
 * durations are invented, and match scripts/experiments/monorepo.ts.
 * Attribute: `changed` (the package selected at the start).
 */
type Name = "core" | "http" | "ui" | "jobs" | "api" | "web";
type Box = { ci: number; uses: Name[]; x: number; y: number };

const REVIEW = 60;
// Listed so that every package comes after its dependencies.
const PACKAGES: Record<Name, Box> = {
  core: { ci: 4, uses: [], x: 120, y: 164 },
  http: { ci: 6, uses: ["core"], x: 120, y: 86 },
  ui: { ci: 8, uses: ["core"], x: 232, y: 86 },
  jobs: { ci: 7, uses: ["core"], x: 8, y: 86 },
  api: { ci: 10, uses: ["http"], x: 64, y: 8 },
  web: { ci: 14, uses: ["http", "ui"], x: 176, y: 8 },
};
const NAMES = Object.keys(PACKAGES) as Name[];
const W = 80;
const H = 40;

function affected(changed: Name) {
  const set = new Set<Name>([changed]);
  for (const name of NAMES) {
    if (PACKAGES[name].uses.some(dep => set.has(dep))) set.add(name);
  }
  return [...set];
}

function longestChain(set: Name[], extra: number) {
  const done = new Map<Name, number>();
  for (const name of set) {
    const { ci, uses } = PACKAGES[name];
    done.set(
      name,
      Math.max(0, ...uses.map(d => done.get(d) ?? 0)) + ci + extra,
    );
  }
  return Math.max(...done.values());
}

const sum = (set: Name[]) => set.reduce((n, name) => n + PACKAGES[name].ci, 0);
const isLibrary = (name: Name) =>
  NAMES.some(other => PACKAGES[other].uses.includes(name));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  svg { display: block; width: 100%; max-width: 26rem; height: auto; margin: 0 auto 1rem; shape-rendering: crispEdges; }
  .edge { fill: none; stroke: var(--border-strong); stroke-width: 1; shape-rendering: geometricPrecision; }
  .head { fill: var(--border-strong); }
  rect { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1; }
  .hit rect { stroke: var(--accent); stroke-width: 3; }
  .changed rect { fill: var(--surface-2); stroke: var(--accent); stroke-width: 3; stroke-dasharray: 6 3; }
  text { fill: var(--muted); font: 10px var(--font-mono); text-anchor: middle; }
  text.name { fill: var(--text); font-weight: 600; font-size: 12px; }
  .hit text, .changed text { fill: var(--text); }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.3rem 0.25rem; border-bottom: 1px solid var(--border); text-align: right; font-weight: 500; }
  th:first-child { width: 46%; text-align: left; }
  td { color: var(--text); }
  .readout { margin: 0.9rem 0 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const ROWS = [
  ["prs", "Pull requests"],
  ["releases", "Releases published"],
  ["ci", "CI minutes"],
  ["wait", "Minutes until done"],
] as const;

function graph() {
  const edges = NAMES.flatMap(name =>
    PACKAGES[name].uses.map(dep => {
      const from = PACKAGES[name];
      const to = PACKAGES[dep];
      const x1 = from.x + W / 2;
      const x2 = to.x + W / 2 + Math.sign(x1 - to.x - W / 2) * 16;
      return `<path class="edge" d="M${x1} ${from.y + H}L${x2} ${to.y - 5}"/><path class="head" d="M${x2 - 4} ${to.y - 7}h8l-4 7z"/>`;
    }),
  );
  const boxes = NAMES.map(name => {
    const { x, y } = PACKAGES[name];
    return `<g data-name="${name}"><rect x="${x}" y="${y}" width="${W}" height="${H}"/><text class="name" x="${x + W / 2}" y="${y + 17}">${name}</text><text class="state" x="${x + W / 2}" y="${y + 32}"></text></g>`;
  });
  return edges.join("") + boxes.join("");
}

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>Change <select>${NAMES.map(n => `<option>${n}</option>`).join("")}</select></label>
    <label><input type="checkbox" checked> one repository uses a build graph</label>
  </div>
  <svg viewBox="0 0 320 212" role="img">${graph()}</svg>
  <table>
    <thead><tr><th scope="col">Cost of the change</th><th scope="col">One repo</th><th scope="col">Many repos</th></tr></thead>
    <tbody>${ROWS.map(([key, label]) => `<tr data-row="${key}"><th scope="row">${label}</th><td></td><td></td></tr>`).join("")}</tbody>
  </table>
  <p class="readout" role="status"></p>`;

class RepoRipple extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const select = root.querySelector("select")!;
    const asked = this.getAttribute("changed") as Name;
    select.value = NAMES.includes(asked) ? asked : "core";
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const changed = root.querySelector("select")!.value as Name;
    const useGraph = root.querySelector("input")!.checked;
    const set = affected(changed);
    const built = useGraph ? set : NAMES;
    const one = {
      prs: 1,
      releases: 0,
      ci: sum(built),
      wait: REVIEW + longestChain(built, 0),
    };
    const many = {
      prs: set.length,
      releases: set.filter(isLibrary).length,
      ci: sum(set),
      wait: longestChain(set, REVIEW),
    };

    for (const group of root.querySelectorAll<SVGGElement>("g[data-name]")) {
      const name = group.dataset.name as Name;
      const state =
        name === changed
          ? "changed"
          : set.includes(name)
            ? "must follow"
            : useGraph
              ? "untouched"
              : "rebuilt too";
      group.setAttribute(
        "class",
        name === changed ? "changed" : set.includes(name) ? "hit" : "",
      );
      group.querySelector(".state")!.textContent = state;
    }
    root
      .querySelector("svg")!
      .setAttribute(
        "aria-label",
        `Dependency graph of six packages. Changing ${changed} affects ${set.join(", ")}.`,
      );
    for (const [key] of ROWS) {
      const cells = root.querySelectorAll(`[data-row="${key}"] td`);
      cells[0].textContent = String(one[key]);
      cells[1].textContent = String(many[key]);
    }
    const gap = many.wait - one.wait;
    const verdict =
      gap > 0
        ? `Many repositories finish ${gap} minutes later, because each pull request waits for the release below it.`
        : gap < 0
          ? `Many repositories finish ${-gap} minutes sooner, because the one repository rebuilds packages that did not change.`
          : "Both finish together, because nothing depends on this change.";
    root.querySelector(".readout")!.textContent =
      `Changing ${changed} affects ${plural(set.length, "package")}. ${verdict}`;
  }
}

customElements.define("gr-repo-ripple", RepoRipple);
