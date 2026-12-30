/**
 * <gr-leaky-join> — build training rows with the feature value from the day of
 * the prediction or with today's value, then compare the test score with the
 * score on live customers. The rows and the model are the toy ones in
 * `scripts/experiments/ml-in-production.ts`, not real data.
 * Authoring contract for interactive figures: docs/figures.md.
 */
type Join = "atEvent" | "today";
type Feature = "logins" | "price";
type Values = { logins: number; price: number };
type Row = { cancelled: boolean; atEvent: Values; today: Values };
type Rule = { atMost: boolean; cut: number };

function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function month(seed: number, size: number): Row[] {
  const next = random(seed);
  return Array.from({ length: size }, () => {
    const habit = next();
    const visits = () =>
      Array.from({ length: 14 }).filter(() => next() < habit).length;
    const logins = visits();
    const price = [10, 20, 40][Math.floor(next() * 3)];
    const risk =
      (logins <= 2 ? 0.6 : logins <= 5 ? 0.35 : 0.12) +
      (price === 40 ? 0.3 : 0);
    const cancelled = next() < risk;
    const later = visits();
    return {
      cancelled,
      atEvent: { logins, price },
      today: { logins: cancelled ? 0 : later, price },
    };
  });
}

const flags = (rule: Rule, value: number) =>
  rule.atMost ? value <= rule.cut : value >= rule.cut;

const accuracy = (rows: Row[], rule: Rule, feature: Feature, join: Join) =>
  rows.filter(row => flags(rule, row[join][feature]) === row.cancelled).length /
  rows.length;

function fit(rows: Row[], feature: Feature, join: Join): Rule {
  let best: Rule = { atMost: true, cut: -1 };
  let top = accuracy(rows, best, feature, join);
  for (const atMost of [true, false]) {
    for (let cut = 0; cut <= 40; cut++) {
      const share = accuracy(rows, { atMost, cut }, feature, join);
      if (share > top) [best, top] = [{ atMost, cut }, share];
    }
  }
  return best;
}

const TRAINING = month(1, 600);
const TESTING = month(2, 300);
const LIVE = month(3, 300);
const SHOWN = [
  ...TRAINING.filter(row => row.cancelled).slice(0, 3),
  ...TRAINING.filter(row => !row.cancelled).slice(0, 3),
];
const STAY = LIVE.filter(row => !row.cancelled).length / LIVE.length;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 2px; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  caption { text-align: left; margin-bottom: 0.4rem; }
  th, td { padding: 0.2rem 0.35rem; text-align: left; border: 1px solid transparent; border-bottom-color: var(--border); font-weight: 400; }
  thead th { color: var(--muted); vertical-align: bottom; }
  /* In a collapsed table, a double border wins over the neighbor's solid one. At 1px it is drawn solid. */
  td.used { border: 1px double var(--text); color: var(--text); font-weight: 600; }
  td.unused { color: var(--muted); }
  .bars { display: grid; grid-template-columns: 7.5rem minmax(0, 1fr) 2.75rem; gap: 0.35rem 0.6rem; align-items: center; margin: 1rem 0; }
  .track { height: 12px; border: 1px solid var(--border-strong); }
  .fill { height: 100%; background: var(--series-1); }
  .fill.live { background: var(--series-2); }
  .fill.stay { background: var(--border-strong); }
  .value { text-align: right; color: var(--text); font-variant-numeric: tabular-nums; }
  .readout { margin: 0; min-height: 6em; color: var(--text); }
  @media (max-width: 34rem) { .readout { min-height: 9em; } th, td { padding-inline: 0.2rem; } }
  @media print { .controls { display: none; } }
`);

const BARS = [
  ["test", "test score"],
  ["live", "live score"],
  ["stay", "always “stays”"],
] as const;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-join="today">join today's value</button>
    <button type="button" data-join="atEvent">join value at event time</button>
    <label>feature <select>
      <option value="logins">logins, last 14 days</option>
      <option value="price">plan price</option>
    </select></label>
  </div>
  <table>
    <caption>Six of 600 training rows. The boxed column is what the model learns from.</caption>
    <thead><tr><th scope="col">customer</th><th scope="col">on event day</th><th scope="col">today</th><th scope="col">cancelled</th></tr></thead>
    <tbody></tbody>
  </table>
  <div class="bars">${BARS.map(
    ([key, name]) =>
      `<span>${name}</span><div class="track" aria-hidden="true"><div class="fill ${key}" data-bar="${key}"></div></div><span class="value" data-value="${key}"></span>`,
  ).join("")}</div>
  <p class="readout" role="status"></p>`;

class LeakyJoin extends HTMLElement {
  declare join: Join;
  declare feature: Feature;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.join = "today";
    this.feature = "logins";
    this.render();
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      this.join = button.dataset.join as Join;
      this.render();
    });
    root.querySelector("select")!.addEventListener("change", event => {
      this.feature = (event.target as HTMLSelectElement).value as Feature;
      this.render();
    });
  }

  render() {
    const root = this.shadowRoot!;
    const { join, feature } = this;
    for (const button of root.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.join === join));
    }
    root.querySelector("tbody")!.innerHTML = SHOWN.map((row, i) => {
      const cell = (side: Join) =>
        `<td class="${side === join ? "used" : "unused"}">${row[side][feature]}</td>`;
      return `<tr><th scope="row">${i + 1}</th>${cell("atEvent")}${cell("today")}<td>${row.cancelled ? "yes" : "no"}</td></tr>`;
    }).join("");

    const rule = fit(TRAINING, feature, join);
    const shares = {
      test: accuracy(TESTING, rule, feature, join),
      live: accuracy(LIVE, rule, feature, "atEvent"),
      stay: STAY,
    };
    const text = (share: number) => `${Math.round(share * 100)}%`;
    for (const [key] of BARS) {
      root.querySelector<HTMLElement>(`[data-bar="${key}"]`)!.style.width =
        text(shares[key]);
      root.querySelector(`[data-value="${key}"]`)!.textContent = text(
        shares[key],
      );
    }

    const what =
      feature === "logins"
        ? `${rule.cut} logins or fewer`
        : `a price of ${rule.cut} or more`;
    const gap =
      feature === "price"
        ? "The price never changes, so both joins give the same rows and the same scores."
        : join === "today"
          ? "The test score is far above the live score, because cancelled customers show 0 logins only after they leave."
          : "The test score is close to the live score, because training saw what live scoring sees.";
    root.querySelector(".readout")!.textContent =
      `The model flags ${what}. Test ${text(shares.test)}, live ${text(shares.live)}. ${gap}`;
  }
}

customElements.define("gr-leaky-join", LeakyJoin);
