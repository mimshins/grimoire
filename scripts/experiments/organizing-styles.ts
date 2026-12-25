// Bytes shipped by three ways of delivering the same styles. The strings are
// generated for real, the same way as in site/assets/figures/style-bytes.ts.
// Run: node scripts/experiments/organizing-styles.ts
import { gzipSync } from "node:zlib";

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

function declarations(i: number, own: number): string[] {
  const out: string[] = [];
  for (let j = 0; j < PER_COMPONENT - own; j++)
    out.push(SHARED[(i * 7 + j * 5) % SHARED.length]);
  for (let k = 0; k < own; k++)
    out.push(`${OWN[k]}:${i * PER_COMPONENT + k + 1}px`);
  return out;
}

function build(components: number, own: number, copies: number) {
  let rules = "";
  let ruleAttrs = "";
  let atomicCss = "";
  let atomicAttrs = "";
  let js = "";
  const atoms = new Map<string, string>();
  for (let i = 0; i < components; i++) {
    const decls = declarations(i, own);
    const name = `c${i.toString(36)}`;
    rules += `.${name}{${decls.join(";")}}`;
    ruleAttrs += ` class="${name}"`.repeat(copies);
    js += `${name}:"${decls.join(";")}",`;
    const names = decls.map(decl => {
      let atom = atoms.get(decl);
      if (atom === undefined) {
        atom = `a${atoms.size.toString(36)}`;
        atoms.set(decl, atom);
        atomicCss += `.${atom}{${decl}}`;
      }
      return atom;
    });
    atomicAttrs += ` class="${names.join(" ")}"`.repeat(copies);
  }
  // [CSS, class attributes in HTML, style text in JavaScript]
  return {
    "Per-component rules": [rules, ruleAttrs, ""],
    "Atomic classes": [atomicCss, atomicAttrs, ""],
    "Runtime CSS-in-JS": [rules, ruleAttrs, js],
  };
}

const gz = (s: string) => (s === "" ? 0 : gzipSync(s).length);

function report(components: number, own: number, copies: number) {
  console.log(
    `\n${components} components, ${own} own of 8, ${copies} copies each`,
  );
  console.table(
    Object.fromEntries(
      Object.entries(build(components, own, copies)).map(
        ([name, [css, attrs, js]]) => [
          name,
          {
            css: css.length,
            attrs: attrs.length,
            js: js.length,
            total: css.length + attrs.length + js.length,
            cssGzip: gz(css),
            totalGzip: gz(css) + gz(attrs) + gz(js),
          },
        ],
      ),
    ),
  );
}

for (const n of [10, 50, 200, 1000]) report(n, 2, 1);
report(200, 2, 10);
report(200, 0, 1);
report(200, 8, 1);
