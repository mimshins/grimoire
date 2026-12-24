/**
 * <gr-serving-timeline> — eight requests that arrive at once, served by a pool
 * of blocking threads or by one event loop, drawn as one timeline per request.
 * Each request computes, waits for a reply, and computes again. The model is
 * the one in scripts/experiments/event-loops-and-thread-pools.ts.
 *
 * Attributes: `model` ("pool" or "loop"), `threads`, `cores`, `cpu`, `wait`
 * (one of the values each control offers).
 */
const COUNT = 8;
const CHOICES = {
  threads: [1, 2, 4, 8],
  cores: [1, 2, 4],
  cpu: [2, 10, 40],
  wait: [0, 50, 100, 200],
} as const;
type Name = keyof typeof CHOICES;
const DEFAULTS: Record<Name, number> = {
  threads: 2,
  cores: 4,
  cpu: 10,
  wait: 100,
};

type Request = { held: number; runs: [number, number][]; done: number };

/**
 * A request holds a thread from its first computation to its end. Computation
 * needs a core, first come, first served, without preemption.
 */
function simulate(threads: number, cores: number, cpu: number, wait: number) {
  const free = Array<number>(cores).fill(0);
  const requests: Request[] = Array.from({ length: COUNT }, () => ({
    held: 0,
    runs: [],
    done: 0,
  }));
  const jobs = Array.from({ length: Math.min(threads, COUNT) }, (_, id) => ({
    id,
    first: true,
    ready: 0,
  }));
  let next = jobs.length;
  while (jobs.length > 0) {
    jobs.sort((a, b) => a.ready - b.ready || a.id - b.id);
    const job = jobs.shift()!;
    const core = free.indexOf(Math.min(...free));
    const start = Math.max(job.ready, free[core]);
    const end = start + cpu / 2;
    free[core] = end;
    const request = requests[job.id];
    request.runs.push([start, end]);
    if (job.first) {
      jobs.push({ id: job.id, first: false, ready: end + wait });
    } else {
      request.done = end;
      if (next < COUNT) {
        requests[next].held = end;
        jobs.push({ id: next++, first: true, ready: end });
      }
    }
  }
  return requests;
}

const LEFT = 26;
const WIDTH = 300;
const ROW = 18;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  select[aria-disabled="true"] { opacity: 0.45; }
  svg { display: block; width: 100%; max-width: 40rem; height: auto; margin-inline: auto; shape-rendering: crispEdges; }
  text { fill: var(--text-2); font: 9px var(--font-mono); dominant-baseline: central; }
  .axis { stroke: var(--chart-axis); stroke-width: 1; }
  .queued { stroke: var(--muted); stroke-width: 1; stroke-dasharray: 2 3; }
  .waiting { fill: none; stroke: var(--series-2); stroke-width: 1; }
  .ready { stroke: var(--text); stroke-width: 2; }
  .cpu { fill: var(--series-1); }
  .legend { display: flex; flex-wrap: wrap; gap: 0.25rem 1rem; margin: 0.75rem 0; padding: 0; list-style: none; }
  .legend svg { display: inline-block; width: 24px; margin: 0 0.35rem 0 0; vertical-align: middle; }
  .readout { margin: 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const select = (name: Name, label: string, unit = "") =>
  `<label>${label} <select name="${name}">${CHOICES[name]
    .map(value => `<option value="${value}">${value}${unit}</option>`)
    .join("")}</select></label>`;

const swatch = (mark: string) =>
  `<svg viewBox="0 0 24 10" aria-hidden="true">${mark}</svg>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>server <select name="model">
      <option value="pool">thread pool</option>
      <option value="loop">event loop</option>
    </select></label>
    ${select("threads", "threads")}
    ${select("cores", "cores")}
    ${select("cpu", "CPU", " ms")}
    ${select("wait", "wait", " ms")}
  </div>
  <svg class="stage" viewBox="0 0 360 ${COUNT * ROW + 22}" role="img"></svg>
  <ul class="legend">
    <li>${swatch('<rect class="cpu" x="0" y="0" width="24" height="10"/>')}computing</li>
    <li>${swatch('<rect class="waiting" x="0.5" y="2.5" width="23" height="5"/>')}waiting for a reply</li>
    <li>${swatch('<line class="ready" x1="0" y1="5" x2="24" y2="5"/>')}waiting for a core</li>
    <li>${swatch('<line class="queued" x1="0" y1="5" x2="24" y2="5"/>')}waiting for a thread</li>
  </ul>
  <p class="readout" role="status"></p>`;

class ServingTimeline extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const controls = (name: string) =>
      root.querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;
    controls("model").value =
      this.getAttribute("model") === "loop" ? "loop" : "pool";
    for (const name of Object.keys(CHOICES) as Name[]) {
      const asked = Number(this.getAttribute(name) ?? Number.NaN);
      const allowed: readonly number[] = CHOICES[name];
      controls(name).value = String(
        allowed.includes(asked) ? asked : DEFAULTS[name],
      );
    }

    const render = () => {
      const loop = controls("model").value === "loop";
      for (const name of ["threads", "cores"]) {
        controls(name).disabled = loop;
        controls(name).setAttribute("aria-disabled", String(loop));
      }
      const value = (name: Name) => Number(controls(name).value);
      const cores = loop ? 1 : value("cores");
      const threads = loop ? COUNT : value("threads");
      const cpu = value("cpu");
      const requests = simulate(threads, cores, cpu, value("wait"));
      const total = Math.max(...requests.map(r => r.done));
      const mean = requests.reduce((sum, r) => sum + r.done, 0) / COUNT;
      const busy = Math.round(((COUNT * cpu) / (total * cores)) * 100);
      const x = (at: number) =>
        Number((LEFT + (at / total) * WIDTH).toFixed(2));

      const rows = requests.map((r, i) => {
        const y = i * ROW + ROW / 2;
        const line = (kind: string, from: number, to: number) =>
          to > from
            ? `<line class="${kind}" x1="${x(from)}" y1="${y}" x2="${x(to)}" y2="${y}"/>`
            : "";
        const [[a, b], [c, d]] = r.runs;
        const replied = b + value("wait");
        const block = (from: number, to: number) =>
          `<rect class="cpu" x="${x(from)}" y="${y - 6}" width="${Math.max(1, x(to) - x(from))}" height="12"/>`;
        const waiting =
          replied > b
            ? `<rect class="waiting" x="${x(b)}" y="${y - 3}" width="${x(replied) - x(b)}" height="6"/>`
            : "";
        return `<text x="0" y="${y}">R${i + 1}</text>${line("queued", 0, r.held)}${line("ready", r.held, a)}${waiting}${line("ready", replied, c)}${block(a, b)}${block(c, d)}<text x="${x(d) + 4}" y="${y}">${d}</text>`;
      });
      const bottom = COUNT * ROW + 4;
      const stage = root.querySelector<SVGSVGElement>(".stage")!;
      stage.innerHTML = `${rows.join("")}<line class="axis" x1="${LEFT}" y1="${bottom}" x2="${LEFT + WIDTH}" y2="${bottom}"/><text x="${LEFT}" y="${bottom + 10}">0 ms</text><text x="${LEFT + WIDTH}" y="${bottom + 10}" text-anchor="end">${total} ms</text>`;

      const who = loop
        ? "One event loop on one core"
        : `A pool of ${threads} thread${threads > 1 ? "s" : ""} on ${cores} core${cores > 1 ? "s" : ""}`;
      const text = `${who} finishes all ${COUNT} requests in ${total} ms. The average request ends at ${mean} ms, and ${loop ? "the loop's core is" : "the cores are"} busy ${busy}% of the time.`;
      stage.setAttribute("aria-label", text);
      root.querySelector(".readout")!.textContent = text;
    };
    root.addEventListener("change", render);
    render();
  }
}

customElements.define("gr-serving-timeline", ServingTimeline);
