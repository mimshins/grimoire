/**
 * <gr-eval-difference> — is one pass rate really higher than another? The reader
 * sets the number of cases, both pass rates, and whether the two runs share
 * cases, and sees the 95% intervals. The verdict is text, not color.
 *
 * No attributes. Authoring contract: docs/figures.md.
 */
const Z = 1.96;
/** With fewer changed cases, even all in one direction is not rare by chance. */
const MIN_CHANGED = 6;
/** The difference axis runs from -SPAN to +SPAN percentage points. */
const SPAN = 40;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 0.6rem 1.25rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; min-width: 0; }
  select { flex: 1 1 6rem; min-width: 0; max-width: 100%; }
  input[type="range"] { flex: 1 1 6rem; min-width: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { min-width: 4ch; color: var(--text); font-variant-numeric: tabular-nums; }
  .readout { margin: 0 0 1rem; min-height: 7.5em; color: var(--text); }
  .row { margin-bottom: 0.9rem; }
  .row p { margin: 0 0 0.3rem; min-height: 3em; font-variant-numeric: tabular-nums; }
  .track { position: relative; height: 1.4rem; border: 1px solid var(--border); overflow: hidden; }
  .span { position: absolute; top: 0.25rem; bottom: 0.25rem; box-sizing: border-box; border: 2px solid var(--series-1); background: var(--surface-2); }
  .point { position: absolute; top: 0; bottom: 0; width: 3px; margin-left: -1px; background: var(--text); }
  .zero { position: absolute; top: 0; bottom: 0; left: 50%; border-left: 2px dashed var(--text-2); }
  .scale { display: flex; justify-content: space-between; margin-top: 0.15rem; }
  @media print { .controls { display: none; } }
`);

const row = (id: string, scale: string[], zero = "") => `
  <div class="row" id="${id}">
    <p></p>
    <div class="track" aria-hidden="true">${zero}<div class="span"></div><div class="point"></div></div>
    <div class="scale" aria-hidden="true">${scale.map(s => `<span>${s}</span>`).join("")}</div>
  </div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>cases <select name="cases">
      <option>20</option><option>50</option><option>100</option><option selected>200</option>
      <option>500</option><option>1000</option><option>2000</option>
    </select></label>
    <label>old passes <input type="range" name="old" min="0" max="100" value="80"> <output></output></label>
    <label>new passes <input type="range" name="new" min="0" max="100" value="86"> <output></output></label>
    <label>runs use <select name="design">
      <option value="separate">different cases</option>
      <option value="0">same cases, one-way changes</option>
      <option value="0.02" selected>same cases, 2% flip back</option>
      <option value="0.05">same cases, 5% flip back</option>
      <option value="0.15">same cases, 15% flip back</option>
    </select></label>
  </div>
  <p class="readout" role="status"></p>
  ${row("old", ["0%", "50%", "100%"])}
  ${row("new", ["0%", "50%", "100%"])}
  ${row("diff", [`-${SPAN}`, "0 (no change)", `+${SPAN}`], '<div class="zero"></div>')}`;

/** Wilson score interval for `p` of `n`. */
function wilson(p: number, n: number): [number, number] {
  const z2 = (Z * Z) / n;
  const mid = p + z2 / 2;
  const half = Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n));
  return [(mid - half) / (1 + z2), (mid + half) / (1 + z2)];
}

/** Exact two-sided sign test: how often chance splits the changed cases this unevenly. */
function signTest(fixed: number, broken: number): number {
  const n = fixed + broken;
  let logTerm = -n * Math.LN2; // logs, because 0.5^2000 underflows
  let tail = 0;
  for (let i = 0; i <= Math.min(fixed, broken); i++) {
    tail += Math.exp(logTerm);
    logTerm += Math.log((n - i) / (i + 1));
  }
  return Math.min(1, 2 * tail);
}

const pct = (x: number) => (x * 100).toFixed(1);
const signed = (x: number) => `${x > 0 ? "+" : ""}${pct(x)}`;

class EvalDifference extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    root.addEventListener("input", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const value = (name: string) =>
      root.querySelector<HTMLInputElement | HTMLSelectElement>(
        `[name="${name}"]`,
      )!.value;
    const n = Number(value("cases"));
    const passOld = Math.round((n * Number(value("old"))) / 100);
    const passNew = Math.round((n * Number(value("new"))) / 100);
    const [outOld, outNew] = root.querySelectorAll("output");
    outOld.textContent = `${value("old")}%`;
    outNew.textContent = `${value("new")}%`;

    const a = passOld / n;
    const b = passNew / n;
    const d = b - a;
    const design = value("design");
    const paired = design !== "separate";

    // Cases that change in both directions, on top of the net change. There
    // cannot be more than the passes and failures left to change.
    const net = passNew - passOld;
    const back = paired
      ? Math.min(
          Math.round(Number(design) * n),
          n - passOld - Math.max(net, 0),
          passOld - Math.max(-net, 0),
        )
      : 0;
    const fixed = Math.max(net, 0) + back;
    const broken = Math.max(-net, 0) + back;
    const changed = fixed + broken;

    const se = paired
      ? Math.sqrt(Math.max(0, changed - n * d * d) / (n - 1) / n)
      : Math.sqrt((a * (1 - a) + b * (1 - b)) / n);
    const low = d - Z * se;
    const high = d + Z * se;

    this.draw(
      "old",
      `Old version: ${passOld} of ${n} pass`,
      wilson(a, n),
      a,
      0,
      1,
    );
    this.draw(
      "new",
      `New version: ${passNew} of ${n} pass`,
      wilson(b, n),
      b,
      0,
      1,
    );
    const label = paired
      ? `Difference: ${signed(d)} points. ${fixed} fixed, ${broken} broken`
      : `Difference: ${signed(d)} points. Cases not shared`;
    this.draw("diff", label, [low, high], d, -SPAN / 100, SPAN / 100);

    const range = `The 95% interval of the difference is ${signed(low)} to ${signed(high)} points.`;
    let verdict: string;
    if (paired && changed === 0) {
      verdict = "No case changed its verdict, so this set shows no difference.";
    } else if (paired && changed < MIN_CHANGED) {
      verdict = `Too few to tell. Only ${changed} cases changed, and chance alone can do that.`;
    } else if (se === 0 && d === 0) {
      verdict =
        "Both runs pass every case, or none. This set shows no difference.";
    } else if (
      paired &&
      (low > 0 || high < 0) &&
      signTest(fixed, broken) >= 0.05
    ) {
      verdict = `Too close to call. ${range} It excludes zero, but a sign test on the changed cases does not.`;
    } else if (low > 0) {
      verdict = `Probably a real gain. ${range} All of it is above zero.`;
    } else if (high < 0) {
      verdict = `Probably a real loss. ${range} All of it is below zero.`;
    } else {
      verdict = `This could be noise. ${range} It includes zero.`;
    }
    root.querySelector(".readout")!.textContent = verdict;
  }

  draw(
    id: string,
    label: string,
    [low, high]: [number, number],
    value: number,
    min: number,
    max: number,
  ) {
    const el = this.shadowRoot!.getElementById(id)!;
    const at = (x: number) =>
      Math.min(100, Math.max(0, ((x - min) / (max - min)) * 100));
    el.querySelector("p")!.textContent =
      `${label}. Interval ${pct(low)} to ${pct(high)}.`;
    const span = el.querySelector<HTMLElement>(".span")!;
    span.style.left = `${at(low)}%`;
    span.style.width = `${at(high) - at(low)}%`;
    el.querySelector<HTMLElement>(".point")!.style.left = `${at(value)}%`;
  }
}

customElements.define("gr-eval-difference", EvalDifference);
