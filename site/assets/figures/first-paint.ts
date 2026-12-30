/**
 * <gr-first-paint> — a small page with one stylesheet and one script, on a
 * timeline. Change the script's attribute, its position, its download time, and
 * the preload scanner, and see when the parser stops and when the content is
 * first painted.
 *
 * The times are givens of a toy model, not measurements. `simulate` is exported
 * so that scripts/experiments/html-to-pixels.ts computes the entry's numbers
 * with the same model.
 */
export const CSS_MS = 300;
export const PARSE_MS = 100;
export const RUN_MS = 50;
const SCALE = 1000;

export type Kind = "classic" | "defer" | "async" | "module";
export type Position = "before" | "after" | "end";
export type Page = {
  kind: Kind;
  position: Position;
  download: number;
  scanner: boolean;
};
type Span = [from: number, to: number];

export function simulate({ kind, position, download, scanner }: Page) {
  const atEnd = position === "end";
  let cssStart = 0;
  const jsStart = atEnd && !scanner ? PARSE_MS : 0;
  const jsEnd = jsStart + download;
  let parsing: Span[] = [[0, PARSE_MS]];
  let stopped: Span[] = [];
  let run: number;
  let parsed = PARSE_MS;
  let paint: number;

  if (kind === "classic" && !atEnd) {
    // Only a stylesheet that the parser has already met holds the script back.
    run = position === "after" ? Math.max(jsEnd, CSS_MS) : jsEnd;
    // Without a scanner, a stylesheet below the script is found after it runs.
    if (position === "before" && !scanner) cssStart = run + RUN_MS;
    stopped = [[0, run + RUN_MS]];
    parsed = run + RUN_MS + PARSE_MS;
    parsing = [[run + RUN_MS, parsed]];
    paint = Math.max(parsed, cssStart + CSS_MS);
  } else if (kind === "classic") {
    run = Math.max(jsEnd, CSS_MS, PARSE_MS);
    parsed = run + RUN_MS;
    stopped = [[PARSE_MS, parsed]];
    paint = CSS_MS;
  } else if (kind === "async") {
    run = Math.max(jsEnd, atEnd ? PARSE_MS : 0);
    if (run < PARSE_MS) {
      parsed = PARSE_MS + RUN_MS;
      parsing = [
        [0, run],
        [run + RUN_MS, parsed],
      ];
      stopped = [[run, run + RUN_MS]];
    }
    paint = Math.max(parsed, CSS_MS);
    // Nothing is painted while the script holds the thread.
    if (run < paint && paint < run + RUN_MS) paint = run + RUN_MS;
  } else {
    run = Math.max(jsEnd, CSS_MS, PARSE_MS);
    paint = CSS_MS;
  }

  return {
    parsing,
    stopped,
    css: [cssStart, cssStart + CSS_MS] as Span,
    js: [jsStart, jsEnd] as Span,
    run: [run, run + RUN_MS] as Span,
    paint,
  };
}

function source({ kind, position }: Page) {
  const attribute = {
    classic: "",
    defer: " defer",
    async: " async",
    module: ' type="module"',
  }[kind];
  const script = `  <script src="app.js"${attribute}></script>`;
  const link = `  <link rel="stylesheet" href="site.css">`;
  const content = `  <h1>Shop</h1> <button>Buy</button>`;
  if (position === "end") {
    return ["<head>", link, "</head>", "<body>", content, script, "</body>"];
  }
  const head = position === "before" ? [script, link] : [link, script];
  return ["<head>", ...head, "</head>", "<body>", content, "</body>"];
}

const styles = `
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  pre { margin: 0 0 1rem; height: 10.5em; overflow: auto; color: var(--text); font: 0.7rem/1.5 var(--font-mono); }
  .row { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); gap: 0.5rem; align-items: center; margin-bottom: 0.35rem; }
  .track { position: relative; height: 1.6rem; border-bottom: 1px solid var(--border); }
  .bar, .paint { position: absolute; top: 0; bottom: 0; box-sizing: border-box; }
  .bar { overflow: hidden; white-space: nowrap; font-size: 0.65rem; line-height: 1.5rem; text-indent: 0.2rem; background: var(--surface-2); border: 1px solid var(--border-strong); color: var(--text); }
  .stop { border: 2px dashed var(--series-2); background: none; }
  .run { border: 2px solid var(--series-1); }
  .paint { border-left: 2px solid var(--text); }
  .axis { display: grid; grid-template-columns: repeat(3, 1fr); margin-left: 7rem; color: var(--muted); }
  .axis :nth-child(2) { text-align: center; }
  .axis :last-child { text-align: right; }
  .readout { margin: 0.9rem 0 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`;

const ROWS = [
  "HTML parser",
  "site.css loads",
  "app.js loads",
  "app.js runs",
] as const;

const select = (name: string, label: string, options: [string, string][]) =>
  `<label>${label} <select name="${name}">${options
    .map(([value, text]) => `<option value="${value}">${text}</option>`)
    .join("")}</select></label>`;

const template = `
  <style>${styles}</style>
  <div class="controls" role="group" aria-label="Figure controls">
    ${select("kind", "Script", [
      ["classic", "no attribute"],
      ["defer", "defer"],
      ["async", "async"],
      ["module", "module"],
    ])}
    ${select("position", "Place", [
      ["after", "head, after CSS"],
      ["before", "head, before CSS"],
      ["end", "end of body"],
    ])}
    ${select("download", "app.js loads in", [
      ["60", "60 ms"],
      ["500", "500 ms"],
    ])}
    <label><input type="checkbox" name="scanner" checked> preload scanner</label>
  </div>
  <pre></pre>
  ${ROWS.map(
    name =>
      `<div class="row"><span>${name}</span><div class="track"></div></div>`,
  ).join("")}
  <div class="axis"><span>0 ms</span><span>500</span><span>1000 ms</span></div>
  <p class="readout" role="status"></p>`;

// Node, which runs the experiment script, has no HTMLElement.
const Base = (globalThis.HTMLElement ?? Object) as typeof HTMLElement;

class FirstPaint extends Base {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = template;
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const value = (name: string) =>
      root.querySelector<HTMLSelectElement>(`[name="${name}"]`)!.value;
    const page: Page = {
      kind: value("kind") as Kind,
      position: value("position") as Position,
      download: Number(value("download")),
      scanner: root.querySelector("input")!.checked,
    };
    const result = simulate(page);
    // The row names each bar. Only a wide stop also carries a word, so none is clipped.
    const bar = ([from, to]: Span, type = "") =>
      `<span class="bar ${type}" style="left:${(from / SCALE) * 100}%;width:${((to - from) / SCALE) * 100}%">${type === "stop" && to - from >= 300 ? "stopped" : ""}</span>`;
    const rows = [
      result.parsing.map(span => bar(span)).join("") +
        result.stopped.map(span => bar(span, "stop")).join(""),
      bar(result.css),
      bar(result.js),
      bar(result.run, "run"),
    ];
    const line = `<span class="paint" style="left:${(result.paint / SCALE) * 100}%"></span>`;
    root.querySelectorAll(".track").forEach((track, i) => {
      track.innerHTML = rows[i] + line;
    });
    root.querySelector("pre")!.textContent = source(page).join("\n");

    const stops = result.stopped.length
      ? `The parser stops from ${result.stopped[0][0]} to ${result.stopped[0][1]} ms.`
      : "The parser never stops.";
    root.querySelector(".readout")!.textContent =
      `Content is first painted at ${result.paint} ms (the vertical line). ${stops} The script runs at ${result.run[0]} ms.`;
  }
}

globalThis.customElements?.define("gr-first-paint", FirstPaint);
