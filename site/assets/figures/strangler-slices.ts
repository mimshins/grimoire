/**
 * <gr-strangler-slices> — four capabilities behind one routing facade, moved
 * from the old system to the new one by one. The reader picks a capability,
 * sets how its requests are routed, injects a mismatch into its new code, rolls
 * back, and deletes its old code. Each row shows the capability's share of all
 * traffic, the part of it the new code answers, and the part answered wrong.
 *
 * Givens: the traffic shares below, and a mismatch that makes every answer of
 * the new code wrong for that capability, so users hit by it are
 * traffic share × routed share. Deleting the old code removes the way back.
 * Authoring contract for interactive figures: docs/figures.md.
 */
type Route = "old" | "compare" | "5" | "50" | "100";
type Cap = { route: Route; bug: boolean; deleted: boolean };

/** Id, name, and percentage of all traffic. */
const CAPS: [string, string, number][] = [
  ["search", "Catalog search", 50],
  ["history", "Order history", 25],
  ["invoices", "Invoices", 15],
  ["checkout", "Checkout", 10],
];
/** Label, and the share of requests the new code answers. */
const ROUTES: Record<Route, [string, number]> = {
  old: ["old only", 0],
  compare: ["parallel run", 0],
  5: ["5% to new", 0.05],
  50: ["50% to new", 0.5],
  100: ["100% to new", 1],
};
const CELLS = 20;

const fresh = (): Record<string, Cap> =>
  Object.fromEntries(
    CAPS.map(([id]) => [id, { route: "old", bug: false, deleted: false }]),
  );
const pct = (n: number) => `${Math.round(n * 100) / 100}%`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); color: var(--text); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { margin: 0; accent-color: var(--accent); }
  input:focus-visible, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  select[data-key="cap"] { width: 11rem; }
  select[data-key="route"] { width: 9.5rem; }
  button { font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border-strong); padding: 0.25rem 0.6rem; cursor: pointer; }
  [aria-disabled="true"] { opacity: 0.45; cursor: default; }
  .rows { border: 1px solid var(--border); }
  .row { display: grid; grid-template-columns: 9.5rem 1fr 13.5rem; gap: 0.75rem; align-items: center; padding: 0.5rem 0.6rem; border-bottom: 1px solid var(--border); outline: 1px solid transparent; outline-offset: -3px; }
  .row:last-child { border-bottom: 0; }
  .row.picked { outline-color: var(--accent); }
  .name { color: var(--text); }
  .name span { display: block; color: var(--muted); }
  .bar { display: grid; grid-template-columns: repeat(${CELLS}, 1fr); gap: 2px; height: 0.9rem; }
  .bar i { background: var(--series-1); }
  .bar i.new { background: none; border: 2px solid var(--series-2); }
  .bar i.bad { border: 0; background: repeating-linear-gradient(45deg, var(--critical) 0 2px, transparent 2px 4px); outline: 1px solid var(--critical); outline-offset: -1px; }
  .state { min-height: 3em; }
  .readout { margin: 0.9rem 0 0.4rem; min-height: 4.5em; color: var(--text); }
  .tally { margin: 0; min-height: 3em; font-variant-numeric: tabular-nums; }
  @media (max-width: 34rem) {
    .row { grid-template-columns: 1fr; gap: 0.3rem; }
    .state { min-height: 1.5em; }
    .readout { min-height: 9em; }
    .tally { min-height: 4.5em; }
  }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>capability <select data-key="cap">${CAPS.map(([id, name]) => `<option value="${id}">${name}</option>`).join("")}</select></label>
    <label>route <select data-key="route">${Object.entries(ROUTES)
      .map(([id, [name]]) => `<option value="${id}">${name}</option>`)
      .join("")}</select></label>
    <label><input type="checkbox" data-key="bug"> inject a mismatch</label>
    <button type="button" data-act="back">roll back</button>
    <button type="button" data-act="delete">delete old code</button>
    <button type="button" data-act="reset">reset</button>
  </div>
  <div class="rows">${CAPS.map(
    ([id, name, share]) =>
      `<div class="row" data-row="${id}"><div class="name">${name}<span>${share}% of traffic</span></div><div class="bar" aria-hidden="true">${"<i></i>".repeat(CELLS)}</div><div class="state"></div></div>`,
  ).join("")}</div>
  <p class="readout" role="status"></p>
  <p class="tally"></p>`;

class StranglerSlices extends HTMLElement {
  declare caps: Record<string, Cap>;
  /** Id of the selected capability. */
  declare pick: string;
  declare q: <T extends Element = HTMLElement>(selector: string) => T;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.caps = fresh();
    this.pick = "history";
    this.q = <T extends Element = HTMLElement>(selector: string) =>
      root.querySelector<T>(selector)!;
    root.addEventListener("change", event =>
      this.changed(event.target as HTMLInputElement),
    );
    root.addEventListener("click", event =>
      this.act(event.target as HTMLElement),
    );
    this.render(
      "Every request goes to the old system. Pick a capability and set its route.",
    );
  }

  changed(control: HTMLInputElement): void {
    const key = control.dataset.key;
    if (key === "cap") {
      this.pick = control.value;
      return this.render(this.describe());
    }
    const cap = this.caps[this.pick];
    if (key === "bug") cap.bug = control.checked;
    else if (!cap.deleted) cap.route = control.value as Route;
    this.render(this.describe());
  }

  act(button: HTMLElement): void {
    const action = button.dataset?.act;
    if (!action || button.getAttribute("aria-disabled") === "true") return;
    const cap = this.caps[this.pick];
    if (action === "reset") {
      this.caps = fresh();
      return this.render("Reset: every request goes to the old system.");
    }
    if (action === "back") {
      cap.route = "old";
      return this.render(
        `Rolled back. The facade sends ${this.label()} to the old system again; no code was deployed or removed.`,
      );
    }
    cap.deleted = true;
    this.render(this.describe());
  }

  label() {
    return CAPS.find(([id]) => id === this.pick)![1].toLowerCase();
  }

  describe() {
    const cap = this.caps[this.pick];
    const [, , share] = CAPS.find(([id]) => id === this.pick)!;
    const name = this.label();
    const routed = ROUTES[cap.route][1];
    if (cap.deleted)
      return cap.bug
        ? `The old code for ${name} is gone, so there is nothing to route back to. ${pct(share)} of all requests stay wrong until a fix ships.`
        : `The old code for ${name} is deleted. This slice is finished, and it can no longer be rolled back.`;
    if (cap.route === "compare")
      return cap.bug
        ? `Parallel run: the comparison logs a mismatch for ${name}. Users still get the old answer, so none of them sees it.`
        : `Parallel run: both systems answer ${name}, the answers match, and users get the old one.`;
    if (!routed)
      return cap.bug
        ? `The new code for ${name} is wrong, but nothing calls it. No user sees it, and nothing has detected it.`
        : `${name[0].toUpperCase()}${name.slice(1)} is answered by the old system only.`;
    return cap.bug
      ? `Mismatch live: ${pct(share)} of traffic × ${pct(routed * 100)} routed = ${pct(share * routed)} of all requests get a wrong answer.`
      : `The new system answers ${pct(routed * 100)} of ${name}, which is ${pct(share * routed)} of all requests.`;
  }

  render(message: string) {
    let onNew = 0;
    let wrong = 0;
    let finished = 0;
    for (const [id, , share] of CAPS) {
      const cap = this.caps[id];
      const routed = ROUTES[cap.route][1];
      onNew += share * routed;
      if (cap.bug) wrong += share * routed;
      if (cap.deleted) finished++;
      const row = this.q(`[data-row="${id}"]`);
      row.classList.toggle("picked", id === this.pick);
      const lit = Math.round(routed * CELLS);
      row.querySelectorAll("i").forEach((cell, i) => {
        cell.className = i < lit ? (cap.bug ? "bad" : "new") : "";
      });
      const code = cap.deleted ? "old deleted" : "old kept";
      const flag = cap.bug ? ", mismatch" : "";
      row.querySelector(".state")!.textContent =
        `${ROUTES[cap.route][0]}, ${code}${flag}`;
    }
    const cap = this.caps[this.pick];
    this.q<HTMLSelectElement>('[data-key="cap"]').value = this.pick;
    const route = this.q<HTMLSelectElement>('[data-key="route"]');
    route.value = cap.route;
    route.setAttribute("aria-disabled", String(cap.deleted));
    this.q<HTMLInputElement>('[data-key="bug"]').checked = cap.bug;
    const can = (act: string, yes: boolean) =>
      this.q(`[data-act="${act}"]`).setAttribute("aria-disabled", String(!yes));
    can("back", !cap.deleted && cap.route !== "old");
    can("delete", !cap.deleted && cap.route === "100");
    this.q(".readout").textContent = message;
    this.q(".tally").textContent =
      `Answered by new code: ${pct(onNew)} of requests. Wrong answers: ${pct(wrong)}. Slices finished: ${finished} of ${CAPS.length}${finished === CAPS.length ? ". The old system can be switched off." : "."}`;
  }
}

customElements.define("gr-strangler-slices", StranglerSlices);
