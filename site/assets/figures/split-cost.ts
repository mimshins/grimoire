/**
 * <gr-split-cost> — what a way of splitting a frontend costs. Choose the split,
 * the number of teams, the kind of change, and whether the framework is shared.
 * The rows show what the first screen downloads and which teams the release
 * ties together. Sizes are givens, as in scripts/experiments/micro-frontends.ts.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const FRAMEWORK = 45;
const PART = 30;
const MAX_TEAMS = 8;

type Split = "app" | "pages" | "parts";

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; cursor: pointer; }
  label.off { opacity: 0.45; cursor: not-allowed; }
  input { accent-color: var(--accent); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  ul { list-style: none; margin: 0 0 0.9rem; padding: 0; display: grid; gap: 0.3rem; }
  li { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr) 6.5rem; gap: 0.6rem; align-items: center; min-height: 1.5rem; }
  li.head { color: var(--muted); }
  .bar { display: flex; gap: 2px; white-space: nowrap; overflow: hidden; }
  .seg { box-sizing: border-box; height: 1.4rem; line-height: calc(1.4rem - 2px); text-align: center; border: 1px solid var(--series-2); color: var(--text); }
  .fw { flex: 0 0 60%; }
  .code { flex: 0 0 calc(40% - 2px); border-color: var(--series-1); background: var(--surface-2); }
  .none { color: var(--muted); }
  .in { color: var(--text); font-weight: 600; }
  li.absent span:first-child { color: var(--muted); }
  li.absent.hidden { visibility: hidden; }
  .totals { margin: 0 0 0.6rem; color: var(--text); font-weight: 600; min-height: 3em; }
  .readout { margin: 0; color: var(--text); min-height: 6em; }
  @media (max-width: 34rem) {
    li { grid-template-columns: 3.6rem minmax(0, 1fr) 4.6rem; gap: 0.35rem; }
    .readout { min-height: 10.5em; }
  }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>split <select name="split">
      <option value="app">one app, code split by route</option>
      <option value="pages">one app per page</option>
      <option value="parts">many apps on one page</option>
    </select></label>
    <label>teams <select name="teams">
      <option>2</option><option>3</option><option>4</option><option>5</option>
      <option>6</option><option>7</option><option>8</option>
    </select></label>
    <label>release <select name="change">
      <option value="feature">a feature of team 1</option>
      <option value="upgrade">a new framework major</option>
    </select></label>
    <label class="share"><input type="checkbox" name="shared"> one shared framework copy</label>
  </div>
  <ul aria-label="Downloads and release by team"></ul>
  <p class="totals"></p>
  <p class="readout" role="status"></p>`;

const framework = `<span class="seg fw">fw ${FRAMEWORK}</span>`;
const code = `<span class="seg code">${PART}</span>`;

class SplitCost extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const field = (name: string) =>
      root.querySelector<HTMLSelectElement>(`[name="${name}"]`)!;
    const split = field("split");
    const teams = field("teams");
    const change = field("change");
    const shared = root.querySelector<HTMLInputElement>('[name="shared"]')!;
    const share = root.querySelector(".share")!;
    const list = root.querySelector("ul")!;
    const totals = root.querySelector(".totals")!;
    const readout = root.querySelector(".readout")!;

    const asked = Math.round(Number(this.getAttribute("teams"))) || 4;
    teams.value = String(Math.max(2, Math.min(MAX_TEAMS, asked)));
    split.value = "parts";
    // The box keeps the reader's choice while one app forces sharing.
    let wantsShared = false;

    const render = () => {
      const mode = split.value as Split;
      const count = Number(teams.value);
      const one = mode === "app";
      const sharing = one || wantsShared;
      shared.checked = sharing;
      shared.setAttribute("aria-disabled", String(one));
      share.classList.toggle("off", one);

      const size = (parts: number) =>
        parts * PART + (sharing ? 1 : parts) * FRAMEWORK;
      const first = size(mode === "parts" ? count : 1);
      const every = size(count);
      const upgrade = change.value === "upgrade";
      const together = one || (upgrade && sharing) ? count : 1;

      const top = sharing
        ? framework
        : `<span class="none">none: one per app</span>`;
      const rows = Array.from({ length: MAX_TEAMS }, (_, i) => {
        const present = i < count;
        const onScreen = present && (mode === "parts" || i === 0);
        const bar = onScreen
          ? `${sharing ? "" : framework}${code}`
          : `<span class="none">loads later</span>`;
        const release = i < together ? `<span class="in">■ in</span>` : "· out";
        return `<li class="${onScreen ? "" : "absent"}${present ? "" : " hidden"}"><span>team ${i + 1}</span><span class="bar">${bar}</span><span>${release}</span></li>`;
      }).join("");
      list.innerHTML = `<li class="head"><span></span><span>kB on the first screen</span><span>release</span></li><li><span>shared</span><span class="bar">${top}</span><span></span></li>${rows}`;

      totals.textContent = `First screen: ${first} kB. After every part: ${every} kB. Teams in the release: ${together} of ${count}.`;

      const bytes = one
        ? "One build holds one framework copy, and each route loads its own code."
        : sharing
          ? "The apps reuse one framework copy, so only their own code adds up."
          : `Each app brings its own framework, so ${mode === "parts" ? "this screen" : "a full tour"} downloads ${count} copies.`;
      const release = one
        ? "Every team’s code ships in one build, so all of it must be releasable."
        : together > 1
          ? "The shared copy changes for everyone, so all teams must be ready at once."
          : upgrade
            ? "Each team carries its own copy, so it upgrades on its own day."
            : "Team 1 releases its app alone.";
      readout.textContent = `${bytes} ${release}`;
    };

    shared.addEventListener("click", event => {
      if (split.value === "app") event.preventDefault();
    });
    root.addEventListener("change", event => {
      if (event.target === shared && split.value !== "app") {
        wantsShared = shared.checked;
      }
      render();
    });
    render();
  }
}

customElements.define("gr-split-cost", SplitCost);
