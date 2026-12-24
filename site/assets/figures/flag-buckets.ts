/**
 * <gr-flag-buckets> — one hundred users and two flags rolled out to the same
 * percentage. Each user's bucket is MurmurHash3 of the flag key and user ID,
 * modulo 100. Untick the flag key and both flags pick the same users.
 *
 * A mark's shape is the primary encoding: solid for "has this flag", a hole in
 * the middle for "has both", a heavy border for "changed in the last step".
 *
 * Attributes: `percent` (initial rollout, 0 to 100 in steps of 5).
 * Authoring contract for interactive figures: docs/figures.md. The numbers at
 * 20% are checked by `scripts/experiments/feature-flags.ts`.
 */
const FLAGS = ["new-checkout", "new-search"];
const USERS = 100;

function murmur3(text: string) {
  let h = 0;
  const mix = (k: number) => {
    k = Math.imul(k, 0xcc9e2d51);
    return Math.imul((k << 15) | (k >>> 17), 0x1b873593);
  };
  let i = 0;
  for (; i + 4 <= text.length; i += 4) {
    h ^= mix(
      text.charCodeAt(i) |
        (text.charCodeAt(i + 1) << 8) |
        (text.charCodeAt(i + 2) << 16) |
        (text.charCodeAt(i + 3) << 24),
    );
    h = (Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64) | 0;
  }
  let tail = 0;
  for (let j = text.length - 1; j >= i; j--) {
    tail = (tail << 8) | text.charCodeAt(j);
  }
  h ^= mix(tail) ^ text.length;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

const bucketsFor = (keyed: boolean) =>
  FLAGS.map(flag =>
    Array.from(
      { length: USERS },
      (_, i) => murmur3(keyed ? `${flag}:user-${i}` : `user-${i}`) % 100,
    ),
  );

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1.25rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.5rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { display: inline-block; min-width: 4ch; color: var(--text); font-variant-numeric: tabular-nums; }
  .readout { margin: 0 0 0.9rem; min-height: 3em; color: var(--text); }
  .stage { display: grid; grid-template-columns: repeat(2, minmax(0, 14rem)); gap: 1.25rem; justify-content: center; }
  .title { margin: 0 0 0.4rem; color: var(--text); }
  svg { display: block; width: 100%; height: auto; shape-rendering: crispEdges; }
  .off { fill: none; stroke: var(--border-strong); stroke-width: 1; }
  .on { fill: var(--series-1); }
  .hole { fill: var(--surface); }
  .changed { fill: none; stroke: var(--text); stroke-width: 2; }
  @media (max-width: 34rem) { .readout { min-height: 7.5em; } .stage { gap: 0.75rem; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>rollout of both flags <input type="range" min="0" max="100" step="5"><output></output></label>
    <label><input type="checkbox" checked> flag name in the hash</label>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    ${FLAGS.map(flag => `<div><p class="title">${flag}</p><svg viewBox="0 0 160 160" role="img"></svg></div>`).join("")}
  </div>`;

class FlagBuckets extends HTMLElement {
  declare range: HTMLInputElement;
  declare keyed: HTMLInputElement;
  declare output: HTMLOutputElement;
  declare readout: HTMLElement;
  declare grids: SVGSVGElement[];
  /** Which users each flag selected at the previous draw. */
  declare previous: boolean[][] | undefined;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.range = root.querySelector<HTMLInputElement>('[type="range"]')!;
    this.keyed = root.querySelector<HTMLInputElement>('[type="checkbox"]')!;
    this.output = root.querySelector("output")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.grids = [...root.querySelectorAll("svg")];

    const asked = Number(this.getAttribute("percent") ?? 20);
    this.range.value = String(Number.isFinite(asked) ? asked : 20);
    root.addEventListener("input", () => this.render());
    this.render();
  }

  render() {
    const percent = Number(this.range.value);
    const on = bucketsFor(this.keyed.checked).map(list =>
      list.map(bucket => bucket < percent),
    );
    const before = this.previous;
    const count = (list: boolean[]) => list.filter(Boolean).length;
    const both = count(on[0].map((value, i) => value && on[1][i]));

    this.grids.forEach((grid, flag) => {
      grid.innerHTML = on[flag]
        .map((has, i) => {
          const x = (i % 10) * 16 + 2;
          const y = Math.floor(i / 10) * 16 + 2;
          const hole =
            has && on[1 - flag][i]
              ? `<rect class="hole" x="${x + 4}" y="${y + 4}" width="4" height="4"/>`
              : "";
          const changed =
            before && before[flag][i] !== has
              ? `<rect class="changed" x="${x - 1}" y="${y - 1}" width="14" height="14"/>`
              : "";
          return `<rect class="${has ? "on" : "off"}" x="${x}" y="${y}" width="12" height="12"/>${hole}${changed}`;
        })
        .join("");
      grid.setAttribute(
        "aria-label",
        `${FLAGS[flag]}: ${count(on[flag])} of ${USERS} users have it.`,
      );
    });

    const moved = before
      ? on.flatMap((list, flag) =>
          list.map((has, i) => Number(has) - Number(before[flag][i])),
        )
      : [];
    const gained = moved.filter(step => step > 0).length;
    const lost = moved.filter(step => step < 0).length;
    const change = before
      ? ` Last step: ${gained} flag assignments added, ${lost} removed.`
      : "";
    this.output.textContent = `${percent}%`;
    this.range.setAttribute("aria-valuetext", `${percent} percent`);
    this.readout.textContent = `At ${percent}%, new-checkout reaches ${count(on[0])} of ${USERS} users and new-search reaches ${count(on[1])}. ${both} users get both.${change}`;
    this.previous = on;
  }
}

customElements.define("gr-flag-buckets", FlagBuckets);
