/**
 * <gr-merge-lane> — one integration lane that tests changes in batches. Pick a
 * batch size, a pipeline duration, and a share of bad changes, and read how many
 * changes the lane decides in a day and how many hide behind one red run.
 *
 * The model is the one in scripts/experiments/continuous-integration.ts: exact
 * expectations, no randomness. Faults are independent, the pipeline always
 * detects them, and a red batch is split in half until each bad change is alone.
 *
 * Attributes: `batch` (1, 2, 4, 8, 16, 32), `minutes` (5, 10, 20, 30, 60),
 * `bad` (percent: 1, 2, 5, 10, 20, 30).
 */
const DAY_MINUTES = 480;
const SIZES = [1, 2, 4, 8, 16, 32];
const MINUTES = [5, 10, 20, 30, 60];
const BAD = [1, 2, 5, 10, 20, 30];

const redChance = (size: number, bad: number) => 1 - (1 - bad) ** size;

/** Expected pipeline runs for one batch: a half is run only if its parent was red. */
function expectedRuns(size: number, bad: number) {
  let total = 1;
  for (let node = size; node > 1; node /= 2) {
    total += (size / node) * 2 * redChance(node, bad);
  }
  return total;
}

const decided = (size: number, minutes: number, bad: number) =>
  ((DAY_MINUTES / minutes) * size) / expectedRuns(size, bad);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.25rem; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stage { display: grid; grid-template-columns: minmax(0, 12rem) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
  p { margin: 0; }
  .title { color: var(--text); margin-bottom: 0.5rem; }
  .slots { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 3px; }
  .slot { aspect-ratio: 1; display: grid; place-items: center; border: 1px dashed var(--border); color: var(--muted); }
  .slot.in { border: 1px solid var(--accent); background: var(--surface-2); color: var(--text); }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  caption { text-align: left; color: var(--text); margin-bottom: 0.5rem; }
  th, td { padding: 0.1rem 0.4rem 0.1rem 0; text-align: left; font-weight: 400; white-space: nowrap; }
  td.value { text-align: right; width: 4.5ch; }
  td.track { width: 100%; }
  .bar { display: block; height: 8px; background: var(--muted); }
  tr.on th, tr.on td { color: var(--text); font-weight: 600; }
  tr.on .bar { background: var(--series-1); }
  .readout { margin-top: 1rem; min-height: 5em; color: var(--text); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .slots { max-width: 14rem; } .readout { min-height: 10.5em; } }
  @media print { .controls { display: none; } }
`);

const options = (values: number[], unit: string) =>
  values
    .map(value => `<option value="${value}">${value}${unit}</option>`)
    .join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>changes per batch<select name="batch">${options(SIZES, "")}</select></label>
    <label>pipeline duration<select name="minutes">${options(MINUTES, " min")}</select></label>
    <label>bad changes<select name="bad">${options(BAD, "%")}</select></label>
  </div>
  <div class="stage">
    <div>
      <p class="title"></p>
      <div class="slots" aria-hidden="true">${"<span class='slot'></span>".repeat(32)}</div>
    </div>
    <table>
      <caption>Changes decided per day</caption>
      <tbody>${SIZES.map(() => `<tr><th scope="row"></th><td class="value"></td><td class="track"><span class="bar"></span></td></tr>`).join("")}</tbody>
    </table>
  </div>
  <p class="readout" role="status"></p>`;

class MergeLane extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;

    const pick = (name: string, allowed: number[], fallback: number) => {
      const asked = Number(this.getAttribute(name));
      const select = root.querySelector<HTMLSelectElement>(
        `select[name="${name}"]`,
      )!;
      select.value = String(allowed.includes(asked) ? asked : fallback);
      return select;
    };
    const batch = pick("batch", SIZES, 8);
    const minutes = pick("minutes", MINUTES, 30);
    const bad = pick("bad", BAD, 5);
    const slots = root.querySelectorAll<HTMLElement>(".slot");
    const rows = root.querySelectorAll("tbody tr");
    const title = root.querySelector<HTMLElement>(".title")!;
    const readout = root.querySelector<HTMLElement>(".readout")!;

    const render = () => {
      const size = Number(batch.value);
      const duration = Number(minutes.value);
      const share = Number(bad.value) / 100;

      title.textContent = `One red run: ${size} ${size === 1 ? "suspect" : "suspects"}`;
      slots.forEach((slot, i) => {
        slot.classList.toggle("in", i < size);
        slot.textContent = i < size ? "?" : "·";
      });

      const totals = SIZES.map(n => decided(n, duration, share));
      const top = Math.max(...totals);
      rows.forEach((row, i) => {
        const on = SIZES[i] === size;
        const [head, value, track] = row.children;
        row.classList.toggle("on", on);
        head.textContent = `${on ? "▶" : "\u00a0"} batch ${SIZES[i]}`;
        value.textContent = String(Math.round(totals[i]));
        (track.firstElementChild as HTMLElement).style.width =
          `${(totals[i] / top) * 100}%`;
      });

      const red = Math.round(redChance(size, share) * 100);
      const extra = 2 * Math.log2(size);
      const found =
        size === 1
          ? "A red run names the bad change at once."
          : `If one change in the batch is bad, naming it takes ${extra} more runs, or ${extra * duration} minutes.`;
      readout.textContent = `With ${size} ${size === 1 ? "change" : "changes"} per batch, ${red}% of first runs turn red, and the lane decides about ${Math.round(decided(size, duration, share))} changes in an 8-hour day. ${found}`;
    };

    root.addEventListener("change", render);
    render();
  }
}

customElements.define("gr-merge-lane", MergeLane);
