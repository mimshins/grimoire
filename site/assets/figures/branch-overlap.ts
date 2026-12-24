/**
 * <gr-branch-overlap> — developers on short or long branches. Every setting does
 * the same edits and only changes how often each branch merges; each bar states
 * how many files its branch and the trunk both changed. The model is the one in
 * scripts/experiments/trunk-based-development.ts, run with one seed.
 *
 * Attributes: `devs` (3, 6, or 12), `life` (1, 2, 5, or 10 days).
 * Authoring contract for interactive figures: docs/figures.md.
 */
const FILES = 200;
const EDITS = 2;
const DAYS = 20;
const TEAMS = [3, 6, 12];
const LIVES = [1, 2, 5, 10];
const LEFT = 28;
const TOP = 16;
const ROW = 16;
const DAY = (360 - LEFT) / DAYS;

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

function branchFiles(dev: number, merged: number, life: number) {
  const files = new Set<number>();
  for (let day = merged - life + 1; day <= merged; day++) {
    for (let edit = 0; edit < EDITS; edit++) {
      files.add(hash(`1/${dev}/${day}/${edit}`) % FILES);
    }
  }
  return files;
}

/** Each merge in the counted days: who, when, and the files both sides changed. */
function simulate(devs: number, life: number) {
  const merges: { dev: number; day: number; both: number }[] = [];
  for (let dev = 0; dev < devs; dev++) {
    for (let day = 0; day < DAYS; day++) {
      if (day % life !== dev % life) continue;
      const now = day + dev / devs;
      const trunk = new Set<number>();
      for (let other = 0; other < devs; other++) {
        if (other === dev) continue;
        for (let at = day - life; at <= day; at++) {
          const time = at + other / devs;
          const merged = (((at - other) % life) + life) % life === 0;
          if (!merged || time <= now - life || time >= now) continue;
          for (const file of branchFiles(other, at, life)) trunk.add(file);
        }
      }
      const mine = branchFiles(dev, day, life);
      const both = [...mine].filter(file => trunk.has(file)).length;
      merges.push({ dev, day, both });
    }
  }
  return merges;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .lives { display: flex; flex-wrap: wrap; gap: 0.35rem; align-items: center; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); background: var(--surface); text-decoration: underline; text-underline-offset: 3px; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  svg { display: block; width: 100%; height: auto; shape-rendering: crispEdges; }
  text { font: 500 10px var(--font-mono); fill: var(--text-2); text-anchor: middle; dominant-baseline: central; }
  .grid { stroke: var(--chart-grid); stroke-width: 1; }
  .branch { fill: none; stroke: var(--border-strong); stroke-width: 1; }
  .hit { fill: var(--surface-2); stroke: var(--accent); stroke-width: 1.5; }
  .hit-text { fill: var(--text); font-weight: 700; }
  .open { stroke-dasharray: 3 3; }
  .readout { margin: 0.9rem 0 0; min-height: 6em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <div class="lives" role="group" aria-label="Branch lifetime">
      <span>branch lives</span>
      ${LIVES.map(n => `<button type="button" data-life="${n}">${n} d</button>`).join("")}
    </div>
    <label>developers <select>${TEAMS.map(n => `<option>${n}</option>`).join("")}</select></label>
  </div>
  <svg viewBox="0 0 360 ${TOP + ROW * 12}" role="img"></svg>
  <p class="readout" role="status"></p>`;

class BranchOverlap extends HTMLElement {
  declare devs: number;
  declare life: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const devs = Number(this.getAttribute("devs"));
    const life = Number(this.getAttribute("life"));
    this.devs = TEAMS.includes(devs) ? devs : 6;
    this.life = LIVES.includes(life) ? life : 5;
    const select = root.querySelector("select")!;
    select.value = String(this.devs);
    select.addEventListener("change", () => {
      this.devs = Number(select.value);
      this.render();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      this.life = Number(button.dataset.life);
      this.render();
    });
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const merges = simulate(this.devs, this.life);
    const marks: string[] = [];
    for (let day = 0; day <= DAYS; day += 5) {
      const x = LEFT + day * DAY;
      marks.push(
        `<line class="grid" x1="${x}" y1="${TOP}" x2="${x}" y2="${TOP + ROW * 12}"/>`,
        `<text x="${Math.min(x, 346)}" y="7">${day === 0 ? "day 0" : day}</text>`,
      );
    }
    const bar = (row: number, from: number, to: number, kind: string) =>
      `<rect class="branch ${kind}" x="${LEFT + from * DAY + 1}" y="${TOP + row * ROW + 2}" width="${(to - from) * DAY - 2}" height="${ROW - 4}"/>`;
    for (let dev = 0; dev < this.devs; dev++) {
      const y = TOP + dev * ROW + ROW / 2;
      marks.push(`<text x="12" y="${y}">D${dev + 1}</text>`);
      let last = 0;
      for (const merge of merges.filter(m => m.dev === dev)) {
        const from = Math.max(0, merge.day + 1 - this.life);
        const to = merge.day + 1;
        last = to;
        const x = LEFT + ((from + to) / 2) * DAY;
        marks.push(
          bar(dev, from, to, merge.both ? "hit" : ""),
          `<text class="${merge.both ? "hit-text" : ""}" x="${x}" y="${y}">${merge.both || "·"}</text>`,
        );
      }
      if (last < DAYS) marks.push(bar(dev, last, DAYS, "open"));
    }
    const total = merges.reduce((sum, m) => sum + m.both, 0);
    const hits = merges.filter(m => m.both > 0).length;
    const svg = root.querySelector("svg")!;
    svg.innerHTML = marks.join("");
    svg.setAttribute(
      "aria-label",
      `Timeline of ${this.devs} developers over ${DAYS} days, with ${merges.length} merged branches.`,
    );
    root.querySelector(".readout")!.textContent =
      `${this.devs} developers, ${this.life}-day branches: ${merges.length} merges, and ${hits} of them met an overlap. In total, ${total} ${total === 1 ? "file was" : "files were"} changed on both sides. The work is the same at every lifetime, ${this.devs * EDITS * DAYS} file edits.`;
    for (const button of root.querySelectorAll("button")) {
      button.setAttribute(
        "aria-pressed",
        String(Number(button.dataset.life) === this.life),
      );
    }
  }
}

customElements.define("gr-branch-overlap", BranchOverlap);
