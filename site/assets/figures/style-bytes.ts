/**
 * <gr-style-bytes> — the bytes that three ways of delivering the same styles
 * send to a browser. The stylesheet, class attributes and script text are
 * generated as real strings and counted (all ASCII, so length is bytes).
 * The generator matches scripts/experiments/organizing-styles.ts.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const SHARED = (
  "display:flex|display:grid|align-items:center|justify-content:space-between|" +
  "flex-direction:column|flex-wrap:wrap|gap:4px|gap:8px|gap:16px|padding:4px|" +
  "padding:8px|padding:16px|padding:24px|margin:0|margin-bottom:8px|" +
  "margin-bottom:16px|color:#111|color:#555|color:#fff|background:#fff|" +
  "background:#f4f4f4|background:#05c|border:1px solid #ddd|border:0|" +
  "border-radius:4px|border-radius:8px|font-size:14px|font-size:16px|" +
  "font-size:20px|font-weight:400|font-weight:700|line-height:1.5|" +
  "text-align:left|text-align:center|position:relative|overflow:hidden|" +
  "cursor:pointer|box-sizing:border-box|white-space:nowrap|list-style:none"
).split("|");
const OWN =
  "width|min-height|max-width|top|left|flex-basis|max-height|min-width".split(
    "|",
  );
const PER_COMPONENT = 8;
const APPROACHES = [
  "Per-component rules",
  "Atomic classes",
  "Runtime CSS-in-JS",
];

type Shipped = {
  css: number;
  attrs: number;
  js: number;
  sample: [string, string, string];
};

/** One entry per approach, in the order of APPROACHES. */
function build(components: number, own: number, copies: number): Shipped[] {
  let rules = 0;
  let ruleAttrs = 0;
  let atomicCss = 0;
  let atomicAttrs = 0;
  let js = 0;
  const atoms = new Map<string, string>();
  const samples: [string, string, string][] = [];
  for (let i = 0; i < components; i++) {
    const decls: string[] = [];
    for (let j = 0; j < PER_COMPONENT - own; j++) {
      decls.push(SHARED[(i * 7 + j * 5) % SHARED.length]);
    }
    for (let k = 0; k < own; k++) {
      decls.push(`${OWN[k]}:${i * PER_COMPONENT + k + 1}px`);
    }
    const name = `c${i.toString(36)}`;
    const rule = `.${name}{${decls.join(";")}}`;
    const attr = ` class="${name}"`;
    const script = `${name}:"${decls.join(";")}",`;
    rules += rule.length;
    ruleAttrs += attr.length * copies;
    js += script.length;
    let newRules = "";
    const names = decls.map(decl => {
      let atom = atoms.get(decl);
      if (atom === undefined) {
        atom = `a${atoms.size.toString(36)}`;
        atoms.set(decl, atom);
        newRules += `.${atom}{${decl}}`;
      }
      return atom;
    });
    const atomicAttr = ` class="${names.join(" ")}"`;
    atomicCss += newRules.length;
    atomicAttrs += atomicAttr.length * copies;
    // Show the second component: by then some atoms already exist.
    if (i === 1) {
      samples.push(
        [`CSS file:\n${rule}`, `HTML:\n<div${attr}>`, "Script text:\nnone"],
        [
          `CSS file, new rules only:\n${newRules || "none, all reused"}`,
          `HTML:\n<div${atomicAttr}>`,
          "Script text:\nnone",
        ],
        [
          `<style> in the server's HTML:\n${rule}`,
          `HTML:\n<div${attr}>`,
          `Script text:\n${script}`,
        ],
      );
    }
  }
  return [
    { css: rules, attrs: ruleAttrs, js: 0, sample: samples[0] },
    { css: atomicCss, attrs: atomicAttrs, js: 0, sample: samples[1] },
    { css: rules, attrs: ruleAttrs, js, sample: samples[2] },
  ];
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  select:focus-visible, pre:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 4.5em; color: var(--text); }
  ul { list-style: none; margin: 0 0 0.9rem; padding: 0; display: grid; gap: 0.75rem; font-variant-numeric: tabular-nums; }
  .name { color: var(--text); }
  .bar { display: flex; height: 12px; margin: 0.2rem 0; background: var(--surface-2); }
  .css { background: var(--series-1); }
  .attrs { background: var(--series-2); }
  .js { box-sizing: border-box; border: 2px solid var(--text-2); }
  .js[hidden] { display: none; }
  .parts { display: flex; flex-wrap: wrap; gap: 0 1rem; min-height: 3em; align-content: flex-start; }
  .parts i { display: inline-block; width: 8px; height: 8px; margin-right: 0.35rem; }
  pre { margin: 0; height: 15rem; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; padding: 0.6rem; border: 1px solid var(--border); color: var(--text); }
  @media (max-width: 34rem) { .readout { min-height: 7.5em; } .parts { flex-direction: column; flex-wrap: nowrap; min-height: 6em; } }
  @media print { .controls { display: none; } }
`);

const select = (
  key: string,
  label: string,
  values: (number | string)[],
  chosen: number,
) =>
  `<label>${label} <select data-key="${key}">${values
    .map(
      (value, i) =>
        `<option value="${i}"${i === chosen ? " selected" : ""}>${value}</option>`,
    )
    .join("")}</select></label>`;

const COMPONENTS = [10, 50, 200, 1000];
const OWNS = [0, 2, 4, 8];
const COPIES = [1, 10, 50];
const bytes = (n: number) => n.toLocaleString("en-US");

class StyleBytes extends HTMLElement {
  declare picked: Record<string, number>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    this.picked = { components: 2, own: 1, copies: 0, shown: 1 };
    root.innerHTML = `
      <div class="controls" role="group" aria-label="Figure controls">
        ${select("components", "components", COMPONENTS, this.picked.components)}
        ${select("own", "own of 8", OWNS, this.picked.own)}
        ${select("copies", "copies", COPIES, this.picked.copies)}
        ${select("shown", "strings", APPROACHES, this.picked.shown)}
      </div>
      <p class="readout" role="status"></p>
      <ul>${APPROACHES.map(
        name => `<li>
          <span class="name">${name}</span>
          <div class="bar" aria-hidden="true"><span class="css"></span><span class="attrs"></span><span class="js"></span></div>
          <div class="parts"><span></span><span><i class="css"></i>CSS <b></b></span><span><i class="attrs"></i>class attributes <b></b></span><span><i class="js"></i>JS <b></b></span></div>
        </li>`,
      ).join("")}</ul>
      <pre tabindex="0" role="region" aria-label="Strings for the second component"></pre>`;
    root.addEventListener("change", event => {
      const control = event.target as HTMLSelectElement;
      this.picked[control.dataset.key!] = Number(control.value);
      this.render();
    });
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const components = COMPONENTS[this.picked.components];
    const own = OWNS[this.picked.own];
    const copies = COPIES[this.picked.copies];
    const results = build(components, own, copies);
    const totals = results.map(r => r.css + r.attrs + r.js);
    const max = Math.max(...totals);
    root.querySelectorAll("li").forEach((row, i) => {
      const { css, attrs, js } = results[i];
      const segments = row.querySelectorAll<HTMLElement>(".bar span");
      const values = [css, attrs, js];
      segments.forEach((segment, s) => {
        segment.style.width = `${(values[s] / max) * 100}%`;
        segment.hidden = values[s] === 0;
      });
      row.querySelector(".parts > span")!.textContent =
        `total ${bytes(totals[i])} B`;
      row.querySelectorAll("b").forEach((cell, s) => {
        cell.textContent = `${bytes(values[s])} B`;
      });
    });
    const [rules, atomic] = totals;
    const change = Math.round((Math.abs(atomic - rules) / rules) * 100);
    root.querySelector(".readout")!.textContent =
      `Atomic classes send ${bytes(atomic)} bytes and per-component rules send ${bytes(rules)}, so atomic sends ${change}% ${atomic < rules ? "less" : "more"} before compression.`;
    root.querySelector("pre")!.textContent =
      results[this.picked.shown].sample.join("\n\n");
  }
}

customElements.define("gr-style-bytes", StyleBytes);
