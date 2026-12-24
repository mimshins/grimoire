/**
 * <gr-topk-merge> — three shards each send their own top list, and a merger
 * adds what it received. Choose the list length, how events are split over the
 * shards, and whether the merger asks a second round for exact counts.
 * Toy counts: they are chosen so that the failure is visible.
 */
const NAMES = ["V", "A", "B", "C", "D", "E", "F", "G", "H", "J", "K", "L"];
const SHARDS = 3;
const K = 3;

/** Views per video on each shard when any server may count any view. */
const BY_SERVER = [
  [50, 90, 70, 60, 10, 5, 5, 5, 5, 5, 5, 5],
  [50, 10, 5, 5, 90, 70, 60, 5, 5, 5, 5, 5],
  [50, 40, 60, 5, 5, 5, 5, 90, 70, 5, 5, 5],
];
/** The shard that owns each video when the split is by video ID. */
const OWNER = [0, 0, 1, 0, 1, 2, 0, 2, 1, 1, 2, 2];

const TOTALS = NAMES.map((_, v) =>
  BY_SERVER.reduce((sum, shard) => sum + shard[v]!, 0),
);
const BY_ID = Array.from({ length: SHARDS }, (_, s) =>
  TOTALS.map((total, v) => (OWNER[v] === s ? total : 0)),
);
const rank = (counts: number[], videos: number[]) =>
  videos.toSorted((a, b) => counts[b]! - counts[a]! || a - b);
const TRUTH = rank(TOTALS, [...NAMES.keys()]).slice(0, K);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .step { display: inline-flex; gap: 0.4rem; align-items: center; }
  output { display: inline-block; min-width: 2ch; text-align: center; color: var(--text); }
  button { font: 500 0.75rem var(--font-mono); min-width: 2rem; height: 2rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  .shards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; }
  h4 { margin: 0 0 0.3rem; font: 600 0.75rem var(--font-mono); color: var(--text); }
  ol { list-style: none; margin: 0; padding: 0; font-variant-numeric: tabular-nums; }
  li { display: grid; grid-template-columns: 1.5ch minmax(0, 1fr) auto; gap: 0.25rem; padding: 0 0.3rem; border: 1px solid transparent; height: 1.55rem; align-items: center; white-space: nowrap; color: var(--muted); }
  li.sent { border-color: var(--border-strong); background: var(--surface-2); color: var(--text); }
  li.asked { border: 1px dashed var(--accent); color: var(--text); }
  li.empty { visibility: hidden; }
  .results { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.5rem; margin-top: 1rem; padding-top: 0.8rem; border-top: 1px solid var(--border); }
  .results li { color: var(--text); }
  .readout { margin: 0.8rem 0 0; min-height: 4.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const list = (title: string, rows: number, id: string) =>
  `<div><h4>${title}</h4><ol data-id="${id}" aria-label="${title}">${"<li><span></span><span></span><span></span></li>".repeat(rows)}</ol></div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <span class="step">list length
      <button type="button" data-step="-1" aria-label="Shorter lists">−</button>
      <output></output>
      <button type="button" data-step="1" aria-label="Longer lists">+</button>
    </span>
    <label>split by <select>
      <option value="server">any server</option>
      <option value="id">video ID</option>
    </select></label>
    <label><input type="checkbox"> second round</label>
  </div>
  <div class="shards">${[1, 2, 3].map(s => list(`shard ${s}`, NAMES.length, `s${s}`)).join("")}</div>
  <div class="results">${list("merged top 3", K, "merged")}${list("true top 3", K, "truth")}</div>
  <p class="readout" role="status"></p>`;

const fill = (row: Element, cells: string[]) =>
  cells.forEach((text, i) => (row.children[i]!.textContent = text));

class TopkMerge extends HTMLElement {
  declare length: number;
  declare byId: boolean;
  declare second: boolean;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const asked = Math.round(Number(this.getAttribute("length"))) || K;
    this.length = Math.max(1, Math.min(NAMES.length, asked));
    this.byId = false;
    this.second = false;

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.length += Number(button.dataset.step);
      this.render();
    });
    root.addEventListener("change", event => {
      const target = event.target as HTMLInputElement | HTMLSelectElement;
      if (target instanceof HTMLSelectElement)
        this.byId = target.value === "id";
      else this.second = target.checked;
      this.render();
    });
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const shards = this.byId ? BY_ID : BY_SERVER;
    const held = shards.map(counts =>
      rank(
        counts,
        [...NAMES.keys()].filter(v => counts[v]! > 0),
      ),
    );
    const sent = held.map(videos => videos.slice(0, this.length));
    const candidates = [...new Set(sent.flat())];
    const merged = TOTALS.map((total, v) =>
      this.second && candidates.includes(v)
        ? total
        : shards.reduce(
            (sum, counts, s) => sum + (sent[s]!.includes(v) ? counts[v]! : 0),
            0,
          ),
    );
    const result = rank(merged, candidates).slice(0, K);

    held.forEach((videos, s) => {
      const rows = root.querySelectorAll(`[data-id="s${s + 1}"] li`);
      rows.forEach((row, i) => {
        const v = videos[i];
        if (v === undefined) {
          row.className = "empty";
          fill(row, ["", "", ""]);
          return;
        }
        const isSent = i < this.length;
        const isAsked = !isSent && this.second && candidates.includes(v);
        row.className = isSent ? "sent" : isAsked ? "asked" : "";
        fill(row, [
          isSent ? "▸" : isAsked ? "?" : "",
          NAMES[v]!,
          String(shards[s]![v]),
        ]);
      });
    });

    const table = (id: string, videos: number[], counts: number[]) =>
      root.querySelectorAll(`[data-id="${id}"] li`).forEach((row, i) => {
        const v = videos[i];
        const wrong = v !== undefined && counts[v] !== TOTALS[v];
        row.className = v === undefined ? "empty" : "";
        fill(
          row,
          v === undefined
            ? ["", "", ""]
            : [`${i + 1}`, NAMES[v]!, `${wrong ? "low " : ""}${counts[v]}`],
        );
      });
    table("merged", result, merged);
    table("truth", TRUTH, TOTALS);

    const missing = TRUTH.filter(v => !result.includes(v)).map(v => NAMES[v]);
    const low = result.filter(v => merged[v] !== TOTALS[v]).map(v => NAMES[v]);
    const order = TRUTH.every((v, i) => result[i] === v);
    let verdict = "Right: the same videos, order, and counts as the truth.";
    if (missing.length)
      verdict = `Wrong: ${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} missing from the merged list.`;
    else if (!order) verdict = "Wrong: the right videos in the wrong order.";
    else if (low.length)
      verdict = `Right videos and order, but the count of ${low.join(" and ")} is too low.`;
    const round =
      this.second && missing.length
        ? " The second round cannot help a video that no shard sent."
        : "";
    root.querySelector(".readout")!.textContent =
      `Each shard sends ${this.length}. ${verdict}${round}`;

    root.querySelector("output")!.textContent = String(this.length);
    const [shorter, longer] = root.querySelectorAll("button");
    shorter!.setAttribute("aria-disabled", String(this.length <= 1));
    longer!.setAttribute("aria-disabled", String(this.length >= NAMES.length));
  }
}

customElements.define("gr-topk-merge", TopkMerge);
