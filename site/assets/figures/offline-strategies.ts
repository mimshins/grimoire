/**
 * <gr-offline-strategies> — one request under four service worker strategies.
 * The reader picks the network and whether the cache holds an older copy, and
 * each row says what arrives, after how long, and what the cache holds next.
 * The times are givens of the model, not measurements.
 */
const LIMIT = 3;
const SLOWEST = 8;
const NETWORKS = { good: 0.2, slow: SLOWEST, gone: null } as const;
type Network = keyof typeof NETWORKS;
type Strategy = "cache" | "network" | "limit" | "revalidate";
type Outcome = {
  gets: "old" | "new" | "error";
  after: number;
  cache: "old" | "new" | "empty";
};

const ROWS: [Strategy, string][] = [
  ["cache", "Cache-first"],
  ["network", "Network-first"],
  ["limit", `Network-first, ${LIMIT} s limit`],
  ["revalidate", "Stale-while-revalidate"],
];

/** `answer` is the seconds the network takes, or null when the request fails. */
function outcome(
  strategy: Strategy,
  answer: number | null,
  saved: boolean,
): Outcome {
  const later = answer === null ? (saved ? "old" : "empty") : "new";
  const fromNetwork: Outcome =
    answer === null
      ? { gets: "error", after: 0, cache: later }
      : { gets: "new", after: answer, cache: later };
  if (!saved) return fromNetwork;
  const old = (after: number, cache: Outcome["cache"] = later): Outcome => ({
    gets: "old",
    after,
    cache,
  });
  if (strategy === "cache") return old(0, "old");
  if (strategy === "revalidate") return old(0);
  if (answer === null) return old(0);
  if (strategy === "limit" && answer > LIMIT) return old(LIMIT);
  return fromNetwork;
}

const GETS = { old: "OLD copy", new: "NEW copy", error: "ERROR, no page" };
const CACHE = { old: "the old copy", new: "the new copy", empty: "nothing" };

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  select, input { font: 500 0.75rem var(--font-mono); accent-color: var(--accent); }
  select:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: minmax(0, 14rem) minmax(0, 1fr); gap: 0.15rem 1rem; padding: 0.6rem 0; border-bottom: 1px solid var(--border); }
  .name { color: var(--text); font-weight: 600; }
  .track { position: relative; height: 0.7rem; margin-top: 0.2rem; background: var(--surface-2); border: 1px solid var(--border-strong); }
  .bar { position: absolute; inset: 0 auto 0 0; min-width: 4px; background: var(--series-1); }
  .result { grid-column: 1 / -1; min-height: 3em; }
  .result b { color: var(--text); }
  .readout { margin: 0.8rem 0 0; min-height: 4.5em; color: var(--text); }
  @media (max-width: 34rem) { li { grid-template-columns: minmax(0, 1fr); } .result { min-height: 4.5em; } .readout { min-height: 7.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>network <select>
      <option value="good">good, ${NETWORKS.good} s</option>
      <option value="slow">slow, ${NETWORKS.slow} s</option>
      <option value="gone">gone</option>
    </select></label>
    <label><input type="checkbox"> cache holds an older copy</label>
  </div>
  <ul aria-label="What each strategy does">${ROWS.map(
    ([, name]) =>
      `<li><span class="name">${name}</span><span class="track" aria-hidden="true"><span class="bar"></span></span><span class="result"></span></li>`,
  ).join("")}</ul>
  <p class="readout" role="status"></p>`;

class OfflineStrategies extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const select = root.querySelector("select")!;
    const checkbox = root.querySelector("input")!;
    const bars = root.querySelectorAll<HTMLElement>(".bar");
    const results = root.querySelectorAll<HTMLElement>(".result");
    const readout = root.querySelector<HTMLElement>(".readout")!;

    const asked = this.getAttribute("network") ?? "";
    select.value = Object.hasOwn(NETWORKS, asked) ? asked : "slow";
    checkbox.checked = this.getAttribute("saved") !== "no";

    const render = () => {
      const network = select.value as Network;
      const saved = checkbox.checked;
      const answer = NETWORKS[network];
      const all = ROWS.map(([strategy]) => outcome(strategy, answer, saved));
      all.forEach(({ gets, after, cache }, i) => {
        const wait = after === 0 ? "at once" : `after ${after} s`;
        bars[i]!.style.width = `${(after / SLOWEST) * 100}%`;
        results[i]!.innerHTML =
          `<b>${GETS[gets]}</b> ${wait}. Next time the cache holds ${CACHE[cache]}.`;
      });
      const count = (kind: Outcome["gets"]) =>
        all.filter(o => o.gets === kind).length;
      const state = saved ? "an older copy saved" : "nothing saved";
      readout.textContent = `Network ${network}, ${state}. Strategies that show the new copy: ${count("new")}. The old copy: ${count("old")}. An error: ${count("error")}.`;
    };
    root.addEventListener("change", render);
    render();
  }
}

customElements.define("gr-offline-strategies", OfflineStrategies);
