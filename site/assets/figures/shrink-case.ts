/**
 * <gr-shrink-case> — a property-based test you run by hand. A comma-list encoder
 * and decoder run for real on random fields until the round trip fails, and the
 * failing input then shrinks one deletion at a time.
 *
 * Attributes: `seed` (first random seed, 1–9999).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, and every part that changes with state has a reserved
 * size, so the figure never shifts.
 */
const SYMBOLS = [..."abcdefgh", ",", "\\"];
const MAX_FIELDS = 5;
const MAX_LENGTH = 6;
const MAX_CASES = 1000;

const encode = (fields: string[], fixed: boolean) =>
  fields
    .map(field =>
      (fixed ? field.replaceAll("\\", "\\\\") : field).replaceAll(",", "\\,"),
    )
    .join(",");

function decode(line: string, fixed: boolean) {
  const fields = [""];
  for (let i = 0; i < line.length; i++) {
    const escape =
      line[i] === "\\" &&
      (line[i + 1] === "," || (fixed && line[i + 1] === "\\"));
    if (escape) fields[fields.length - 1] += line[++i];
    else if (line[i] === ",") fields.push("");
    else fields[fields.length - 1] += line[i];
  }
  return fields;
}

const roundTrips = (fields: string[], fixed: boolean) => {
  const back = decode(encode(fields, fixed), fixed);
  return back.length === fields.length && back.every((f, i) => f === fields[i]);
};

/** mulberry32: small, seeded, and the same in every browser. */
function random(seed: number) {
  let state = seed >>> 0;
  return (below: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below);
  };
}

/** Every input one deletion smaller, whole fields first. */
function smaller(fields: string[]) {
  const out: string[][] = [];
  if (fields.length > 1)
    fields.forEach((_, i) => out.push(fields.toSpliced(i, 1)));
  fields.forEach((field, i) => {
    for (let j = 0; j < field.length; j++)
      out.push(fields.with(i, field.slice(0, j) + field.slice(j + 1)));
  });
  return out;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; }
  /* Room for five rows plus the extra lines of merged tags, which wrap on a phone. */
  .rows { min-height: 18em; margin-bottom: 0.75rem; }
  th, td { text-align: left; vertical-align: top; font-weight: 400; padding: 0.2rem 0.4rem; border-bottom: 1px solid var(--border); white-space: pre-wrap; overflow-wrap: anywhere; }
  th { color: var(--muted); }
  th:first-child, td:first-child { width: 2.5rem; }
  th:last-child, td:last-child { width: 4.5rem; }
  td { color: var(--text); height: 1.5em; }
  tr.differs td:last-child { color: var(--critical); font-weight: 600; }
  .line { margin: 0 0 0.75rem; min-height: 4.5em; color: var(--text); word-break: break-all; }
  .line span { color: var(--muted); display: block; }
  .readout { margin: 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="one">try one input</button>
    <button type="button" data-action="run">run until failure</button>
    <button type="button" data-action="shrink">shrink one step</button>
    <button type="button" data-action="seed">new seed</button>
    <label><input type="checkbox"> fix the encoder</label>
  </div>
  <div class="rows"><table>
    <thead><tr><th scope="col">#</th><th scope="col">tag in</th><th scope="col">tag out</th><th scope="col">match</th></tr></thead>
    <tbody>${"<tr><td></td><td></td><td></td><td></td></tr>".repeat(MAX_FIELDS)}</tbody>
  </table></div>
  <p class="line"><span></span><code></code></p>
  <p class="readout" role="status"></p>`;

class ShrinkCase extends HTMLElement {
  declare seed: number;
  declare next: (below: number) => number;
  declare input: string[];
  /** Random inputs tried with this seed. */
  declare cases: number;
  declare steps: number;
  declare fixed: boolean;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;

    const asked = Math.round(Number(this.getAttribute("seed")));
    this.fixed = false;
    this.restart(asked >= 1 && asked <= 9999 ? asked : 1);
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const { action } = button.dataset;
      if (action === "one") this.sample(1);
      else if (action === "run") this.sample(MAX_CASES);
      else if (action === "shrink") this.shrink();
      else this.restart((this.seed % 9999) + 1);
      this.render();
    });
    root.addEventListener("change", event => {
      this.fixed = (event.target as HTMLInputElement).checked;
      this.restart(this.seed);
      this.render();
    });
  }

  restart(seed: number) {
    this.seed = seed;
    this.next = random(seed);
    this.input = [];
    this.cases = 0;
    this.steps = 0;
    this.message = `Seed ${seed}, ${this.fixed ? "fixed" : "buggy"} encoder. Property: decoding an encoded list gives the same list back.`;
  }

  /** Tries up to `limit` random inputs and stops at the first failure. */
  sample(limit: number) {
    for (let i = 0; i < limit; i++) {
      this.input = Array.from({ length: 1 + this.next(MAX_FIELDS) }, () =>
        Array.from(
          { length: this.next(MAX_LENGTH + 1) },
          () => SYMBOLS[this.next(SYMBOLS.length)],
        ).join(""),
      );
      this.cases++;
      if (!roundTrips(this.input, this.fixed)) {
        this.message = `Input ${this.cases} from seed ${this.seed} broke the property. Now shrink it.`;
        return;
      }
    }
    this.message =
      limit === 1
        ? `Input ${this.cases} from seed ${this.seed} passed. One passing input proves very little.`
        : `${this.cases} inputs from seed ${this.seed} all passed. No counterexample found, which is not a proof.`;
  }

  shrink() {
    const candidates = smaller(this.input);
    const index = candidates.findIndex(c => !roundTrips(c, this.fixed));
    if (index < 0) return;
    this.input = candidates[index]!;
    this.steps++;
    this.message = smaller(this.input).every(c => roundTrips(c, this.fixed))
      ? `Step ${this.steps}: minimal. Deleting any one thing now makes the property pass. Seed ${this.seed} replays the whole run.`
      : `Step ${this.steps}: smaller input number ${index + 1} is the first that still fails, so keep it.`;
  }

  failing() {
    return this.input.length > 0 && !roundTrips(this.input, this.fixed);
  }

  render() {
    const root = this.shadowRoot!;
    const has = this.input.length > 0;
    const line = encode(this.input, this.fixed);
    const back = has ? decode(line, this.fixed) : [];
    root.querySelectorAll("tbody tr").forEach((row, i) => {
      const given = this.input[i];
      const got = back[i];
      const differs = given !== got;
      const cells = [
        given === undefined && got === undefined ? "" : String(i + 1),
        given === undefined ? "" : `"${given}"`,
        got === undefined ? "" : `"${got}"`,
        given === undefined ? "" : differs ? "✗ no" : "yes",
      ];
      row.classList.toggle("differs", given !== undefined && differs);
      cells.forEach((text, j) => (row.children[j]!.textContent = text));
    });
    root.querySelector(".line span")!.textContent = "encoded line:";
    root.querySelector("code")!.textContent = has ? line : "(no input yet)";
    root.querySelector(".readout")!.textContent = this.message;

    const failing = this.failing();
    const minimal =
      failing && smaller(this.input).every(c => roundTrips(c, this.fixed));
    const disabled = {
      one: failing,
      run: failing,
      shrink: !failing || minimal,
    };
    for (const [action, off] of Object.entries(disabled)) {
      root
        .querySelector(`[data-action="${action}"]`)!
        .setAttribute("aria-disabled", String(off));
    }
  }
}

customElements.define("gr-shrink-case", ShrinkCase);
