/**
 * <gr-taste-table> — a tiny matrix factorization the reader can operate. Five
 * viewers, four films, two factors each. Changing a rating refits the factors
 * by alternating least squares and redraws every predicted cell. A plain number
 * is a given rating, a number with "~" and a dashed box is a prediction, and a
 * heavy outline marks a prediction that the last change moved.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const USERS = ["Ana", "Ben", "Chi", "Dee", "Eve"];
const FILMS = ["Chase", "Heist", "Picnic", "Wedding"];
/** 0 means no rating. Eve starts with none. */
const START = [
  [5, 0, 1, 0],
  [4, 5, 0, 2],
  [1, 0, 5, 4],
  [0, 2, 4, 0],
  [0, 0, 0, 0],
];
const LAMBDA = 0.5;
const SWEEPS = 100;

type Vec = [number, number];

/** Least squares for one vector, given the other side's vectors. */
function solve(rows: [Vec, number][]): Vec {
  let a = LAMBDA;
  let b = 0;
  let d = LAMBDA;
  let x = 0;
  let y = 0;
  for (const [[q0, q1], target] of rows) {
    a += q0 * q0;
    b += q0 * q1;
    d += q1 * q1;
    x += q0 * target;
    y += q1 * target;
  }
  const det = a * d - b * b;
  return [(d * x - b * y) / det, (a * y - b * x) / det];
}

function fit(ratings: number[][]) {
  const known = ratings.flat().filter(Boolean);
  const mean = known.length
    ? known.reduce((sum, r) => sum + r, 0) / known.length
    : 3;
  // A fixed start makes the same ratings give the same factors.
  let films: Vec[] = [
    [0.8, 0.1],
    [0.6, 0.3],
    [-0.7, 0.2],
    [-0.5, -0.4],
  ];
  let users: Vec[] = [];
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    users = ratings.map(row =>
      solve(
        row.flatMap((r, f): [Vec, number][] =>
          r ? [[films[f], r - mean]] : [],
        ),
      ),
    );
    films = films.map((_, f) =>
      solve(
        ratings.flatMap((row, u): [Vec, number][] =>
          row[f] ? [[users[u], row[f] - mean]] : [],
        ),
      ),
    );
  }
  const predicted = users.map(p =>
    films.map(q =>
      Math.min(5, Math.max(1, mean + p[0] * q[0] + p[1] * q[1])).toFixed(1),
    ),
  );
  return { users, films, predicted };
}

const factors = (v: Vec) =>
  v
    .map(n => `${n < -0.05 ? "−" : "+"}${Math.abs(n).toFixed(1)}`)
    .map(text => `<span>${text}</span>`)
    .join("");
const PICKERS = [
  ["viewer", "user", USERS],
  ["film", "film", FILMS],
] as const;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  table { width: 100%; max-width: 32rem; table-layout: fixed; border-collapse: separate; border-spacing: 3px; font-variant-numeric: tabular-nums; }
  th { padding: 0.2rem 0; font-weight: 600; color: var(--text); text-align: center; vertical-align: bottom; overflow-wrap: anywhere; }
  th span { display: block; font-weight: 400; color: var(--muted); }
  th[scope="row"] { text-align: left; vertical-align: middle; }
  td { height: 2.6rem; padding: 0; text-align: center; border: 2px solid transparent; }
  td.given { color: var(--text); font-weight: 700; font-size: 0.95rem; background: var(--surface-2); border-color: var(--border-strong); border-style: solid; }
  td.guess { border: 1px dashed var(--border-strong); }
  td.moved { border: 2px solid var(--accent); color: var(--text); }
  .readout { margin: 0.75rem 0 0; min-height: 4.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${PICKERS.map(([text, pick, names]) => `<label>${text} <select data-pick="${pick}">${names.map((name, i) => `<option value="${i}">${name}</option>`).join("")}</select></label>`).join("")}
    <label>rating <select data-pick="rating"><option value="0">none</option>${[1, 2, 3, 4, 5].map(n => `<option value="${n}">${n}</option>`).join("")}</select></label>
    <button type="button">reset</button>
  </div>
  <table></table>
  <p class="readout" role="status"></p>`;

class TasteTable extends HTMLElement {
  declare ratings: number[][];
  declare user: HTMLSelectElement;
  declare film: HTMLSelectElement;
  declare rating: HTMLSelectElement;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const pick = (name: string) =>
      root.querySelector<HTMLSelectElement>(`[data-pick="${name}"]`)!;
    this.user = pick("user");
    this.film = pick("film");
    this.rating = pick("rating");
    this.reset();

    root.addEventListener("change", event => {
      const u = Number(this.user.value);
      const f = Number(this.film.value);
      if (event.target !== this.rating) {
        this.rating.value = String(this.ratings[u][f]);
        return;
      }
      const before = fit(this.ratings).predicted;
      this.ratings[u][f] = Number(this.rating.value);
      this.render(before, `${USERS[u]}, ${FILMS[f]}`);
    });
    root.querySelector("button")!.addEventListener("click", () => this.reset());
  }

  reset() {
    this.ratings = START.map(row => [...row]);
    this.user.value = "4";
    this.film.value = "1";
    this.rating.value = "0";
    this.render();
  }

  render(before?: string[][], changed?: string) {
    const { users, films, predicted } = fit(this.ratings);
    let moved = 0;
    const head = FILMS.map(
      (name, f) => `<th scope="col">${name}${factors(films[f])}</th>`,
    ).join("");
    const body = USERS.map((name, u) => {
      const cells = this.ratings[u]
        .map((given, f) => {
          if (given) return `<td class="given">${given}</td>`;
          // Compare in tenths: 3.3 − 3.1 is just under 0.2 in floating point.
          const big =
            before !== undefined &&
            Math.round(
              Math.abs(Number(predicted[u][f]) - Number(before[u][f])) * 10,
            ) >= 2;
          if (big) moved++;
          return `<td class="${big ? "moved" : "guess"}">~${predicted[u][f]}</td>`;
        })
        .join("");
      return `<tr><th scope="row">${name}${factors(users[u])}</th>${cells}</tr>`;
    }).join("");

    const root = this.shadowRoot!;
    root.querySelector("table")!.innerHTML =
      `<thead><tr><th></th>${head}</tr></thead><tbody>${body}</tbody>`;
    root.querySelector(".readout")!.textContent = changed
      ? `${changed} changed. The model refit, and ${moved} of the empty cells moved by 0.2 stars or more.`
      : "Eve has no ratings, so every film gets the average for her. Give her one rating and watch her row.";
  }
}

customElements.define("gr-taste-table", TasteTable);
