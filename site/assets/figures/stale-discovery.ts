/**
 * <gr-stale-discovery> — one instance of four dies. Each row is a caller, and
 * its bar lasts as long as that caller still sends requests to the dead
 * instance. The reader changes the registry's expiry, the callers' cache time,
 * and what a caller does when a request fails.
 *
 * Model (matches scripts/experiments/service-discovery.ts): 10 callers, each
 * sending 2 requests per second to the dead instance; a failure is known at
 * once; a retry always reaches a healthy instance. No attributes.
 */
const CALLERS = 10;
const RATE = 2;
const WINDOW = 180;
const EJECT_AFTER = 3;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: end; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.2rem; flex: 1 1 9rem; min-width: 0; }
  label.check { display: flex; gap: 0.4rem; align-items: center; flex-basis: 100%; }
  select { width: 100%; }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .row { display: grid; grid-template-columns: 2.2rem minmax(0, 1fr) 6.5rem; gap: 0.5rem; align-items: center; height: 1.5rem; }
  .row span:last-child { text-align: right; white-space: nowrap; color: var(--text); }
  .track { position: relative; height: 0.8rem; background: var(--surface-2); border: 1px solid var(--border); }
  .bar { position: absolute; inset: 0 auto 0 0; min-width: 2px; background: var(--series-2); }
  .bar.stuck { background: repeating-linear-gradient(90deg, var(--series-2) 0 6px, transparent 6px 9px); }
  .mark { position: absolute; top: -3px; bottom: -3px; border-left: 2px solid var(--text); }
  .axis { display: flex; justify-content: space-between; margin: 0.2rem 7rem 0 2.7rem; }
  p { margin: 0.9rem 0 0; min-height: 9em; color: var(--text); }
  @media (min-width: 34rem) { p { min-height: 6em; } label.check { flex-basis: auto; } }
  @media print { .controls { display: none; } }
`);

const template = document.createElement("template");
template.innerHTML = `
  <div class="controls">
    <label>Registry drops it after
      <select data-key="expiry">
        <option value="10">10 s</option>
        <option value="30">30 s</option>
        <option value="90" selected>90 s</option>
      </select>
    </label>
    <label>Callers refresh
      <select data-key="refresh">
        <option value="0">on push</option>
        <option value="5">every 5 s</option>
        <option value="30" selected>every 30 s</option>
        <option value="60">every 60 s</option>
      </select>
    </label>
    <label>When a request fails
      <select data-key="policy">
        <option value="none" selected>give up</option>
        <option value="retry">retry elsewhere</option>
        <option value="eject">eject after 3</option>
        <option value="both">retry and eject</option>
      </select>
    </label>
    <label class="check"><input type="checkbox"> c10 never refreshes</label>
  </div>
  <div class="rows"></div>
  <div class="axis"><span>0 s, dies</span><span>${WINDOW} s</span></div>
  <p role="status"></p>
`;

class StaleDiscovery extends HTMLElement {
  #bars: HTMLElement[] = [];
  #marks: HTMLElement[] = [];
  #texts: HTMLElement[] = [];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.append(template.content.cloneNode(true));
    const rows = root.querySelector(".rows")!;
    for (let i = 0; i < CALLERS; i++) {
      const row = document.createElement("div");
      row.className = "row";
      row.innerHTML = `<span>c${i + 1}</span><div class="track"><div class="bar"></div><div class="mark"></div></div><span></span>`;
      rows.append(row);
      this.#bars.push(row.querySelector(".bar")!);
      this.#marks.push(row.querySelector(".mark")!);
      this.#texts.push(row.querySelector("span:last-child")!);
    }
    root.addEventListener("change", () => this.#draw());
    this.#draw();
  }

  #draw() {
    const root = this.shadowRoot!;
    const value = (key: string) =>
      root.querySelector<HTMLSelectElement>(`[data-key="${key}"]`)!.value;
    const expiry = Number(value("expiry"));
    const refresh = Number(value("refresh"));
    const policy = value("policy");
    const stuck = root.querySelector("input")!.checked;
    const retries = policy === "retry" || policy === "both";
    const ejects = policy === "eject" || policy === "both";

    let sent = 0;
    let lastRegistry = 0;
    for (let i = 0; i < CALLERS; i++) {
      const never = stuck && i === CALLERS - 1;
      const learns = never
        ? Infinity
        : expiry + (refresh * (i + 0.5)) / CALLERS;
      const stops = Math.min(
        learns,
        ejects ? EJECT_AFTER / RATE : Infinity,
        WINDOW,
      );
      const requests = Math.round(stops * RATE);
      sent += requests;
      lastRegistry = Math.max(lastRegistry, learns);
      this.#bars[i]!.style.width = `${(stops / WINDOW) * 100}%`;
      this.#bars[i]!.classList.toggle("stuck", stops === WINDOW);
      this.#marks[i]!.hidden = never;
      this.#marks[i]!.style.left =
        `${(Math.min(learns, WINDOW) / WINDOW) * 100}%`;
      this.#texts[i]!.textContent =
        stops === WINDOW ? `${requests}+ sent` : `${requests} sent`;
    }

    const known = Number.isFinite(lastRegistry)
      ? `The last caller gets the new list at ${Math.round(lastRegistry)} s.`
      : "c10 never gets the new list.";
    const outcome = retries
      ? "Every one is retried, so no call fails, but each costs a wasted attempt."
      : "Each one is a failed call.";
    root.querySelector("p")!.textContent =
      `The registry drops the dead instance at ${expiry} s. ${known} In the first ${WINDOW} s, callers send ${sent.toLocaleString("en-US")} requests to it. ${outcome}`;
  }
}

customElements.define("gr-stale-discovery", StaleDiscovery);
