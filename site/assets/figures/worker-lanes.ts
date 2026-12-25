/**
 * <gr-worker-lanes> — one job run five ways: whole on the main thread, in
 * slices, or in a worker with its data copied or moved. A timeline shows both
 * threads and every frame, and a table compares the five. It is a model with
 * fixed costs, not a measurement: the same rules as
 * scripts/experiments/web-workers.ts.
 *
 * Attributes: `mode`, `job` (ms), `data` (MB) set the starting choice.
 * Authoring contract: docs/figures.md.
 */
const FRAME = 16.7;
const RENDER = 4;
const COPY = 5;

const MODES = {
  main: "main, one piece",
  slice40: "main, 40 ms slices",
  slice8: "main, 8 ms slices",
  copy: "worker, data copied",
  transfer: "worker, data moved",
};
type Mode = keyof typeof MODES;
const JOBS = ["10", "50", "200", "600"];
const DATA = ["0.1", "1", "8"];

/** A stretch of work. `copy` marks time spent writing or reading a message. */
type Span = { at: number; length: number; copy: boolean };

function run(mode: Mode, job: number, mb: number) {
  const side = mode === "copy" ? COPY * mb : 0;
  const worker: Span[] = [];
  const todo: { ready: number; length: number; copy: boolean }[] = [];
  if (mode === "main") {
    todo.push({ ready: 0, length: job, copy: false });
  } else if (mode === "slice8" || mode === "slice40") {
    const slice = mode === "slice8" ? 8 : 40;
    for (let at = 0; at < job; at += slice) {
      todo.push({ ready: 0, length: Math.min(slice, job - at), copy: false });
    }
  } else {
    worker.push(
      { at: side, length: side, copy: true },
      { at: side * 2, length: job, copy: false },
      { at: side * 2 + job, length: side, copy: true },
    );
    todo.push(
      { ready: 0, length: side, copy: true },
      { ready: side * 3 + job, length: side, copy: true },
    );
  }

  const main: Span[] = [];
  const painted: boolean[] = []; // one entry per frame that came due
  let free = 0;
  let done = 0;
  const paintUntil = (time: number) => {
    while ((painted.length + 1) * FRAME <= time) {
      const start = Math.max((painted.length + 1) * FRAME, free);
      if (start > time) break;
      const latest = Math.floor(start / FRAME + 1e-9);
      while (painted.length < latest - 1) painted.push(false);
      painted.push(true);
      free = start + RENDER;
    }
  };
  for (const { ready, length, copy } of todo) {
    paintUntil(Math.max(free, ready));
    const at = Math.max(free, ready);
    main.push({ at, length, copy });
    free = done = at + length;
  }
  paintUntil(free);
  return {
    main,
    worker,
    painted,
    dropped: painted.filter(ok => !ok).length,
    done: Math.round(done),
  };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 0.9rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  svg { display: block; width: 100%; max-width: 28rem; height: auto; margin: 0 auto 0.8rem; }
  text { fill: var(--text-2); font: 10px var(--font-mono); }
  .lane { stroke: var(--chart-grid); stroke-width: 1; }
  .job { fill: var(--series-1); }
  .copy { fill: none; stroke: var(--series-2); stroke-width: 1.5; }
  .ok { fill: var(--text-2); }
  .miss { stroke: var(--text); stroke-width: 1.2; }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; margin-bottom: 0.8rem; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.15rem 0.25rem; text-align: right; font-weight: 400; border-bottom: 1px solid var(--border); }
  th:first-child { width: 56%; text-align: left; white-space: nowrap; }
  thead th { color: var(--muted); }
  tr.on th, tr.on td { color: var(--text); background: var(--surface-2); font-weight: 600; }
  .readout { margin: 0; min-height: 6em; color: var(--text); }
  @media (min-width: 34rem) { .readout { min-height: 3em; } }
  @media print { .controls { display: none; } }
`);

const options = (values: string[], labels: string[]) =>
  values.map((v, i) => `<option value="${v}">${labels[i]}</option>`).join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>run <select name="mode">${options(Object.keys(MODES), Object.values(MODES))}</select></label>
    <label>job <select name="job">${options(
      JOBS,
      JOBS.map(v => `${v} ms`),
    )}</select></label>
    <label>data <select name="data">${options(
      DATA,
      DATA.map(v => `${v} MB`),
    )}</select></label>
  </div>
  <svg viewBox="0 0 320 92" role="img"></svg>
  <table aria-label="The five ways compared">
    <thead><tr><th scope="col">way</th><th scope="col">dropped</th><th scope="col">done</th></tr></thead>
    <tbody></tbody>
  </table>
  <p class="readout" role="status"></p>`;

const LEFT = 48;
const WIDTH = 264;

class WorkerLanes extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const defaults = { mode: "main", job: "200", data: "8" };
    const allowed = { mode: Object.keys(MODES), job: JOBS, data: DATA };
    for (const select of root.querySelectorAll("select")) {
      const name = select.name as keyof typeof defaults;
      const asked = this.getAttribute(name) ?? "";
      select.value = allowed[name].includes(asked) ? asked : defaults[name];
    }
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const [mode, job, mb] = [...root.querySelectorAll("select")].map(
      select => select.value,
    ) as [Mode, string, string];
    const all = (Object.keys(MODES) as Mode[]).map(key => ({
      key,
      ...run(key, Number(job), Number(mb)),
    }));
    const now = all.find(result => result.key === mode)!;
    // One scale for all five ways, so that switching compares lengths.
    const end = Math.max(50, ...all.map(result => result.done));
    const x = (ms: number) => LEFT + (ms / end) * WIDTH;

    const bars = (spans: Span[], y: number) =>
      spans
        .filter(span => span.length > 0)
        .map(
          span =>
            `<rect class="${span.copy ? "copy" : "job"}" x="${x(span.at).toFixed(1)}" y="${y}" width="${Math.max(1, (span.length / end) * WIDTH - 0.6).toFixed(1)}" height="16"/>`,
        )
        .join("");
    const frames = now.painted
      .map((ok, i) => {
        const at = x((i + 1) * FRAME);
        return ok
          ? `<rect class="ok" x="${(at - 1.5).toFixed(1)}" y="60" width="3" height="3"/>`
          : `<path class="miss" d="M${(at - 2).toFixed(1)} 59l4 5m0 -5l-4 5"/>`;
      })
      .join("");
    const svg = root.querySelector("svg")!;
    svg.setAttribute(
      "aria-label",
      `Timeline, ${MODES[mode]}: ${now.dropped} frames dropped, job done at ${now.done} ms.`,
    );
    svg.innerHTML =
      [
        ["main", 12],
        ["worker", 38],
        ["frames", 62],
      ]
        .map(
          ([name, y]) =>
            `<text x="0" y="${Number(y) + 3}">${name}</text><line class="lane" x1="${LEFT}" x2="${LEFT + WIDTH}" y1="${Number(y) + 9}" y2="${Number(y) + 9}"/>`,
        )
        .join("") +
      bars(now.main, 4) +
      bars(now.worker, 30) +
      frames +
      `<text x="${LEFT}" y="86">0</text><text x="${LEFT + WIDTH}" y="86" text-anchor="end">${end} ms</text>`;

    root.querySelector("tbody")!.innerHTML = all
      .map(result => {
        const on = result.key === mode;
        return `<tr class="${on ? "on" : ""}"><th scope="row">${on ? "▶ " : "\u00a0\u00a0"}${MODES[result.key]}</th><td>${result.dropped}</td><td>${result.done} ms</td></tr>`;
      })
      .join("");

    const longest = Math.max(0, ...now.main.map(span => span.length));
    root.querySelector(".readout")!.textContent =
      `With ${MODES[mode]}, the longest block on the main thread is ${longest} ms. The page drops ${now.dropped} ${now.dropped === 1 ? "frame" : "frames"}, and the job ends after ${now.done} ms.`;
  }
}

customElements.define("gr-worker-lanes", WorkerLanes);
