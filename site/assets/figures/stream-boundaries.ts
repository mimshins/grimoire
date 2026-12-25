/**
 * <gr-stream-boundaries> — a page with three slow data sources, rendered two
 * ways. The reader picks each source's delay and where the boundaries go, then
 * moves through time and compares a server that waits for everything with one
 * that streams. Render and network time are ignored: only data waits count.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const PARTS = ["Price", "Reviews", "Related"];
const DELAYS = [50, 200, 800, 2000];
const PLACES = [
  ["shell", "in the shell"],
  ["own", "own boundary"],
  ["join", "with the one above"],
];
const END = 2200;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; gap: 0.6rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .part { display: grid; grid-template-columns: 6rem minmax(0, 8rem) minmax(0, 13rem); gap: 0.5rem; align-items: center; }
  .part label { display: grid; min-width: 0; }
  .part select { width: 100%; }
  .time { display: grid; grid-template-columns: 6rem minmax(0, 1fr); gap: 0.5rem; align-items: center; }
  input { width: 100%; margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .pages { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem; }
  h4 { margin: 0 0 0.4rem; font: 600 0.75rem var(--font-mono); color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0.4rem; display: grid; gap: 0.4rem; border: 1px solid var(--border-strong); }
  li { box-sizing: border-box; height: 3.4rem; padding: 0.3rem 0.45rem; overflow: hidden; border: 1px solid transparent; color: var(--muted); }
  li[data-state="waiting"] { border: 1px dashed var(--border-strong); }
  li[data-state="ready"] { border: 1px solid var(--accent); color: var(--text); background: var(--surface-2); }
  .facts { margin: 0.4rem 0 0; min-height: 4.5em; white-space: pre-line; font-variant-numeric: tabular-nums; }
  .readout { margin: 0.9rem 0 0; min-height: 6em; color: var(--text); }
  @media (max-width: 34rem) {
    .part { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
    .part > span { grid-column: 1 / -1; }
    .readout { min-height: 9em; }
    .facts { min-height: 7.5em; }
  }
  @media print { .controls { display: none; } }
`);

const option = (value: string | number, text: string) =>
  `<option value="${value}">${text}</option>`;

const controls = PARTS.map(
  (name, i) => `
    <div class="part" role="group" aria-label="${name}">
      <span>${name}</span>
      <label><span class="hidden">${name} delay</span><select data-delay="${i}">${DELAYS.map(ms => option(ms, `${ms} ms`)).join("")}</select></label>
      <label><span class="hidden">${name} boundary</span><select data-place="${i}">${PLACES.slice(
        0,
        i === 0 ? 2 : 3,
      )
        .map(([value, text]) => option(value, text))
        .join("")}</select></label>
    </div>`,
).join("");

const page = (id: string, title: string) => `
  <section>
    <h4>${title}</h4>
    <ul data-page="${id}" aria-label="${title} page">
      <li></li><li></li><li></li><li></li>
    </ul>
    <p class="facts" data-facts="${id}"></p>
  </section>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${controls}
    <label class="time"><span>Time</span><input type="range" min="0" max="${END}" step="50"></label>
  </div>
  <div class="pages">${page("blocked", "Blocked")}${page("streamed", "Streamed")}</div>
  <p class="readout" role="status"></p>`;

class StreamBoundaries extends HTMLElement {
  declare delays: number[];
  declare places: string[];
  declare time: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.delays = [200, 800, 2000];
    this.places = ["shell", "own", "own"];
    this.time = 400;
    root
      .querySelectorAll<HTMLSelectElement>("[data-delay]")
      .forEach((el, i) => {
        el.value = String(this.delays[i]);
      });
    root
      .querySelectorAll<HTMLSelectElement>("[data-place]")
      .forEach((el, i) => {
        el.value = this.places[i];
      });
    const slider = root.querySelector("input")!;
    slider.value = String(this.time);
    root.addEventListener("input", event => {
      const el = event.target as HTMLInputElement | HTMLSelectElement;
      const { delay, place } = el.dataset;
      if (delay !== undefined) this.delays[Number(delay)] = Number(el.value);
      else if (place !== undefined) this.places[Number(place)] = el.value;
      else this.time = Number(el.value);
      this.render();
    });
    this.render();
  }

  /** When each part reaches the screen in the streamed page, and the shell. */
  schedule() {
    const groups: number[][] = [];
    const shell: number[] = [];
    // "join" follows the part above, which may be in the shell or in a group.
    let above = shell;
    this.places.forEach((place, i) => {
      if (place === "own") groups.push((above = []));
      else if (place === "shell") above = shell;
      above.push(i);
    });
    const slowest = (members: number[]) =>
      Math.max(0, ...members.map(i => this.delays[i]));
    const first = slowest(shell);
    const at = PARTS.map(() => first);
    for (const group of groups) {
      const time = Math.max(first, slowest(group));
      for (const i of group) at[i] = time;
    }
    return { first, at };
  }

  render() {
    const root = this.shadowRoot!;
    const { first, at } = this.schedule();
    const complete = Math.max(...this.delays);
    const changes = new Set(at.filter(time => time > first)).size;
    const now = this.time;

    const draw = (id: string, start: number, times: number[]) => {
      const rows = root.querySelectorAll<HTMLElement>(`[data-page="${id}"] li`);
      rows.forEach((row, i) => {
        const name = i === 0 ? "Title" : PARTS[i - 1];
        const ready = i === 0 ? start : times[i - 1];
        const state = now < start ? "blank" : now < ready ? "waiting" : "ready";
        row.dataset.state = state;
        row.textContent =
          state === "blank"
            ? "blank"
            : state === "waiting"
              ? `${name}: loading…`
              : `${name}: shown`;
      });
    };
    const whole = PARTS.map(() => complete);
    draw("blocked", complete, whole);
    draw("streamed", first, at);

    const facts = (id: string, start: number, later: number) => {
      root.querySelector(`[data-facts="${id}"]`)!.textContent =
        `First paint: ${start} ms\nComplete: ${complete} ms\nLater changes: ${later}`;
    };
    facts("blocked", complete, 0);
    facts("streamed", first, changes);

    const shown = at.filter(time => now >= time).length;
    const blocked =
      now < complete
        ? "the blocked page is blank"
        : "the blocked page is complete";
    const streamed =
      now < first
        ? "the streamed page is blank too"
        : `the streamed page shows its title and ${shown} of 3 parts`;
    root.querySelector('[role="status"]')!.textContent =
      `At ${now} ms, ${blocked}, and ${streamed}.`;
  }
}

customElements.define("gr-stream-boundaries", StreamBoundaries);
