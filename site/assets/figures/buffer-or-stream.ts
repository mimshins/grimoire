/**
 * <gr-buffer-or-stream> — a response body travels from a server through a proxy
 * to a client. The proxy either streams each chunk on as it arrives or buffers
 * the whole body before sending any of it. The top plot is what the client has
 * received over time, with the other mode dashed for comparison; the bottom plot
 * is what the proxy holds. A server failure at 60% of the body ends in a clean
 * 502 when the proxy buffered, and in a truncated 200 when it streamed.
 *
 * Model, in closed form: the server produces 20 MB/s; streaming runs at the
 * slower of the server and the client's link and holds a constant 1 MB window
 * at the proxy; buffering reads the whole body at the server's rate, then sends
 * it at the link's rate. The time axis is fixed by the body size and the link,
 * so switching mode or failure redraws on the same scale.
 * Authoring contract for interactive figures: docs/figures.md.
 */
const SERVER = 20;
const WINDOW = 1;
const FAIL_AT = 0.6;
const X0 = 46;
const X1 = 348;
const TOP = { y: 18, h: 88 };
const LOW = { y: 140, h: 48 };

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); color: var(--text); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  svg { display: block; width: 100%; max-width: 30rem; height: auto; shape-rendering: crispEdges; }
  .grid { stroke: var(--chart-grid); stroke-width: 1; }
  .tick { fill: var(--muted); font: 10px var(--font-mono); }
  .end { text-anchor: end; }
  .mid { text-anchor: middle; }
  .panel { fill: var(--text-2); font: 10px var(--font-mono); letter-spacing: 0.04em; }
  .line { fill: none; stroke-width: 2; shape-rendering: geometricPrecision; }
  .client { stroke: var(--series-1); }
  .ghost { fill: none; stroke: var(--muted); stroke-width: 1; stroke-dasharray: 4 3; shape-rendering: geometricPrecision; }
  .held { stroke: var(--series-2); }
  .mark { fill: var(--text); }
  .fail { stroke: var(--critical); stroke-width: 2; }
  .readout { margin: 0.9rem 0 0.5rem; min-height: 3em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.2rem; font-variant-numeric: tabular-nums; }
  li { display: grid; grid-template-columns: 9.5rem minmax(0, 1fr); min-height: 1.5em; }
  li b { font-weight: 600; color: var(--text); }
  @media (max-width: 34rem) { .readout { min-height: 4.5em; } li { grid-template-columns: 8rem minmax(0, 1fr); } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>body <select data-key="size"><option value="20">20 MB</option><option value="200">200 MB</option><option value="2000">2 GB</option></select></label>
    <label>proxy <select data-key="mode"><option value="stream">streams</option><option value="buffer">buffers whole</option></select></label>
    <label>server <select data-key="fail"><option value="no">completes</option><option value="yes">fails at 60%</option></select></label>
    <label>client link <select data-key="link"><option value="5">5 MB/s</option><option value="20">20 MB/s</option><option value="80">80 MB/s</option></select></label>
  </div>
  <svg viewBox="0 0 360 222" role="img"></svg>
  <p class="readout" role="status"></p>
  <ul aria-label="Results">
    <li><span>first body byte</span><b data-out="first"></b></li>
    <li><span>last body byte</span><b data-out="last"></b></li>
    <li><span>proxy holds, peak</span><b data-out="peak"></b></li>
    <li><span>client sees</span><b data-out="seen"></b></li>
  </ul>`;

type Mode = "stream" | "buffer";
type Control = "size" | "mode" | "fail" | "link";
/** Seconds, and megabytes at that time. */
type Point = [number, number];
type Panel = { y: number; h: number };
type Run = {
  client: Point[];
  proxy: Point[];
  first: number | null;
  last: number | null;
  peak: number;
  failAt: [number, number, "client" | "proxy"] | null;
  seen: string;
};

const mb = (value: number) =>
  value >= 1000
    ? `${+(value / 1000).toFixed(2)} GB`
    : `${+value.toFixed(1)} MB`;
const pairs = (...v: number[]) =>
  v.flatMap<Point>((value, i) => (i % 2 ? [] : [[value, v[i + 1]]]));
const secs = (value: number) =>
  value < 1 ? `${+value.toFixed(2)} s` : `${+value.toFixed(1)} s`;

function run(mode: Mode, size: number, link: number, fail: boolean): Run {
  const axis = size / SERVER + size / link;
  if (mode === "stream") {
    const rate = Math.min(SERVER, link);
    const got = fail ? FAIL_AT * size : size;
    const end = got / rate;
    const held = Math.min(WINDOW, size);
    return {
      client: pairs(0, 0, end, got, axis, got),
      proxy: pairs(0, held, end, held, end, 0, axis, 0),
      first: WINDOW / rate,
      last: fail ? null : end,
      peak: held,
      failAt: fail ? [end, got, "client"] : null,
      seen: fail ? `200, cut off at ${mb(got)}` : "200, complete",
    };
  }
  const full = size / SERVER;
  if (fail) {
    const at = (FAIL_AT * size) / SERVER;
    return {
      client: pairs(0, 0, axis, 0),
      proxy: pairs(0, 0, at, FAIL_AT * size, at, 0, axis, 0),
      first: null,
      last: null,
      peak: FAIL_AT * size,
      failAt: [at, FAIL_AT * size, "proxy"],
      seen: `502 at ${secs(at)}, no body`,
    };
  }
  const done = full + size / link;
  return {
    client: pairs(0, 0, full, 0, done, size, axis, size),
    proxy: pairs(0, 0, full, size, done, 0, axis, 0),
    first: full + WINDOW / link,
    last: done,
    peak: size,
    failAt: null,
    seen: "200, complete",
  };
}

class BufferOrStream extends HTMLElement {
  declare svg: SVGSVGElement;
  declare readout: HTMLElement;
  declare out: Record<string, HTMLElement>;
  declare selects: Record<Control, HTMLSelectElement>;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.svg = root.querySelector("svg")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.out = Object.fromEntries(
      [...root.querySelectorAll<HTMLElement>("[data-out]")].map(el => [
        el.dataset.out,
        el,
      ]),
    );
    this.selects = Object.fromEntries(
      [...root.querySelectorAll("select")].map(el => [el.dataset.key, el]),
    );
    const pick = (key: Control, fallback: string) => {
      const wanted = this.getAttribute(key) ?? fallback;
      const select = this.selects[key];
      const valid = [...select.options].some(option => option.value === wanted);
      select.value = valid ? wanted : fallback;
    };
    pick("size", "200");
    pick("mode", "stream");
    pick("fail", "no");
    pick("link", "5");
    this.message =
      "Switch the proxy's mode; compare the solid and dashed lines.";
    this.render();
    root.addEventListener("change", event => {
      const key = (event.target as HTMLSelectElement).dataset.key;
      const value = (event.target as HTMLSelectElement).value;
      this.message = {
        size: `The body is now ${mb(Number(value))}.`,
        mode:
          value === "stream"
            ? "The proxy now streams: each chunk goes on as it arrives."
            : "The proxy now buffers: nothing goes on until it has it all.",
        fail:
          value === "yes"
            ? "The server now fails after 60% of the body."
            : "The server now produces the whole body.",
        link: `The client's link now carries ${value} MB/s.`,
      }[key as Control];
      this.render();
    });
  }

  render() {
    const size = Number(this.selects.size.value);
    const link = Number(this.selects.link.value);
    const mode = this.selects.mode.value as Mode;
    const fail = this.selects.fail.value === "yes";
    const axis = size / SERVER + size / link;
    const now = run(mode, size, link, fail);
    const other = run(
      mode === "stream" ? "buffer" : "stream",
      size,
      link,
      fail,
    );
    const x = (t: number) => +(X0 + ((X1 - X0) * t) / axis).toFixed(1);
    const y = (panel: Panel, v: number) =>
      +(panel.y + panel.h - (panel.h * v) / size).toFixed(1);
    const path = (points: Point[], panel: Panel) =>
      points
        .map(([t, v], i) => `${i ? "L" : "M"}${x(t)} ${y(panel, v)}`)
        .join("");
    const square = (t: number, v: number, panel: Panel) =>
      `<rect class="mark" x="${x(t) - 3}" y="${y(panel, v) - 3}" width="6" height="6"/>`;
    const cross = ([t, v, where]: NonNullable<Run["failAt"]>) => {
      const cx = x(t);
      const cy = y(where === "client" ? TOP : LOW, v);
      return `<path class="fail" d="M${cx - 5} ${cy - 5}L${cx + 5} ${cy + 5}M${cx - 5} ${cy + 5}L${cx + 5} ${cy - 5}"/>`;
    };
    const frame = (panel: Panel, title: string) =>
      `<text class="panel" x="${X0}" y="${panel.y - 6}">${title}</text>` +
      `<line class="grid" x1="${X0}" x2="${X1}" y1="${panel.y}" y2="${panel.y}"/>` +
      `<line class="grid" x1="${X0}" x2="${X1}" y1="${panel.y + panel.h}" y2="${panel.y + panel.h}"/>` +
      `<text class="tick end" x="${X0 - 5}" y="${panel.y + 3}">${mb(size)}</text>` +
      `<text class="tick end" x="${X0 - 5}" y="${panel.y + panel.h + 3}">0</text>`;
    const ticks = [0, 0.25, 0.5, 0.75, 1]
      .map(
        share =>
          `<line class="grid" x1="${x(axis * share)}" x2="${x(axis * share)}" y1="${LOW.y + LOW.h}" y2="${LOW.y + LOW.h + 4}"/>` +
          `<text class="tick ${share === 1 ? "end" : "mid"}" x="${x(axis * share)}" y="${LOW.y + LOW.h + 15}">${secs(axis * share)}</text>`,
      )
      .join("");
    const marks =
      (now.first !== null
        ? square(now.first, Math.min(WINDOW, size), TOP)
        : "") +
      (now.last !== null ? square(now.last, size, TOP) : "") +
      (now.failAt ? cross(now.failAt) : "");

    this.svg.setAttribute(
      "aria-label",
      `Bytes at the client and bytes held by the proxy over ${secs(axis)}, proxy ${mode === "stream" ? "streaming" : "buffering"} a ${mb(size)} body.`,
    );
    this.svg.innerHTML =
      frame(TOP, "CLIENT HAS RECEIVED") +
      frame(LOW, "PROXY HOLDS") +
      ticks +
      `<text class="tick end" x="${X1}" y="${LOW.y + LOW.h + 28}">time</text>` +
      `<path class="ghost" d="${path(other.client, TOP)}"/>` +
      `<path class="line client" d="${path(now.client, TOP)}"/>` +
      `<path class="line held" d="${path(now.proxy, LOW)}"/>` +
      marks;
    this.readout.textContent = this.message;
    this.out.first.textContent = now.first === null ? "none" : secs(now.first);
    this.out.last.textContent = now.last === null ? "none" : secs(now.last);
    this.out.peak.textContent = mb(now.peak);
    this.out.seen.textContent = now.seen;
  }
}

customElements.define("gr-buffer-or-stream", BufferOrStream);
