/**
 * <gr-render-timeline> — one page load, four places to render it. The reader
 * sets the network delay, the server time, the script size, and the device, and
 * reads when content shows and when the page reacts. A toy model: the same sums
 * as `scripts/experiments/where-to-render.ts`. Outline and fill carry the state,
 * and every time is also written out.
 */
const EDGE_TO_ORIGIN = 120;
const RENDER = 40;
const BANDWIDTH_MBIT = 10;

const CONTROLS = [
  ["edge", "Network round trip", [10, 30, 100], 30, " ms"],
  ["data", "Server reads data", [10, 60, 500, 1500], 60, " ms"],
  ["kb", "Script size", [50, 150, 300, 600], 300, " KB"],
  ["msPerKb", "Device time per KB", [1, 4], 1, " ms"],
] as const;

type Inputs = Record<(typeof CONTROLS)[number][0], number>;
type Row = { name: string; shell?: number; content: number; reacts: number };

function model({ edge, data, kb, msPerKb }: Inputs): Row[] {
  const origin = edge + EDGE_TO_ORIGIN;
  const setup = 2 * edge;
  const script = edge + (kb * 8) / BANDWIDTH_MBIT + kb * msPerKb;
  const csr = setup + edge + script + origin + data;
  const ssr = setup + origin + data + RENDER;
  const cached = setup + edge;
  return [
    { name: "In the browser", content: csr, reacts: csr },
    { name: "On each request", content: ssr, reacts: ssr + script },
    { name: "Before the request", content: cached, reacts: cached + script },
    {
      name: "Shell + your part",
      shell: cached,
      content: ssr,
      reacts: Math.max(ssr, cached + script),
    },
  ];
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: 0.5rem 0.75rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.2rem; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.8rem; font-variant-numeric: tabular-nums; }
  .name { display: block; color: var(--text); }
  .times { display: block; min-height: 3em; }
  .bar { display: block; position: relative; height: 14px; border-bottom: 1px solid var(--border-strong); }
  .bar span, .legend i { position: absolute; top: 0; bottom: 1px; box-sizing: border-box; }
  .shell { border: 1px dashed var(--text-2); }
  .seen { border: 2px solid var(--series-2); }
  .works { background: var(--series-1); }
  .axis { display: flex; justify-content: space-between; margin-top: 0.3rem; }
  .legend { display: flex; flex-wrap: wrap; gap: 0.3rem 1rem; margin-top: 0.7rem; }
  .legend b { font-weight: 400; display: inline-flex; gap: 0.4rem; align-items: center; }
  .legend i { position: static; display: inline-block; width: 16px; height: 10px; }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${CONTROLS.map(
      ([key, label, values, initial, unit]) =>
        `<label>${label}<select name="${key}">${values
          .map(
            value =>
              `<option value="${value}"${value === initial ? " selected" : ""}>${value}${unit}</option>`,
          )
          .join("")}</select></label>`,
    ).join("")}
  </div>
  <p class="readout" role="status"></p>
  <ul aria-label="Timeline for each place to render"></ul>
  <div class="axis"><span>0 ms</span><span class="end"></span></div>
  <div class="legend" aria-hidden="true">
    <b><i class="shell"></i>shell only</b>
    <b><i class="seen"></i>content, no script yet</b>
    <b><i class="works"></i>reacts</b>
  </div>`;

class RenderTimeline extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const inputs = Object.fromEntries(
      [...root.querySelectorAll("select")].map(select => [
        select.name,
        Number(select.value),
      ]),
    ) as Inputs;
    const rows = model(inputs);
    const end = Math.ceil(Math.max(...rows.map(row => row.reacts)) / 500) * 500;
    const span = (kind: string, from: number, to: number) =>
      to > from
        ? `<span class="${kind}" style="left: ${(from / end) * 100}%; width: ${((to - from) / end) * 100}%"></span>`
        : "";

    root.querySelector("ul")!.innerHTML = rows
      .map(row => {
        const times =
          row.shell === undefined
            ? `content ${row.content}\u00a0ms · reacts ${row.reacts}\u00a0ms`
            : `shell ${row.shell}\u00a0ms · your part ${row.content}\u00a0ms · reacts ${row.reacts}\u00a0ms`;
        return `<li><span class="name">${row.name}</span><span class="bar" aria-hidden="true">${span("shell", row.shell ?? row.content, row.content)}${span("seen", row.content, row.reacts)}${span("works", row.reacts, end)}</span><span class="times">${times}</span></li>`;
      })
      .join("");
    root.querySelector(".end")!.textContent = `${end} ms`;

    const [browser, request, built] = rows;
    root.querySelector(".readout")!.textContent =
      `A page built before the request shows content at ${built.content} ms. ` +
      `A page rendered on each request shows it at ${request.content} ms, and its script-only controls ignore clicks for ${request.reacts - request.content} ms more. ` +
      `A page rendered in the browser shows nothing until ${browser.content} ms.`;
  }
}

customElements.define("gr-render-timeline", RenderTimeline);
