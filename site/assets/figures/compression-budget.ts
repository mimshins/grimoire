/**
 * <gr-compression-budget> — one response sent twice, as it is and compressed,
 * over a chosen link. Each lane is a timeline from the first byte compressed to
 * the last byte decompressed; segment order and the text beside each lane carry
 * the meaning, and color only reinforces it.
 *
 * Data: `scripts/experiments/compression.ts`, one run on an Apple M4 Pro with
 * Node 24.20 (sizes exact; times are medians on one core). Transfer time is
 * size ÷ link speed only: round trips and slow start are left out.
 *
 * Attributes: `payload` (tiny, small, html, list, media), `codec` (gzip, br,
 * zstd), `link` (index into LINKS). Authoring contract: docs/figures.md.
 */
type Entry = {
  bytes: number;
  /** Per codec, one row per level: level, size, compress ms, decompress ms. */
  codecs: Record<string, [number, number, number, number][]>;
};

const DATA: Record<string, Entry> = JSON.parse(
  '{"tiny":{"bytes":155,"codecs":{"gzip":[[1,152,0.0075,0.0041],[6,152,0.0066,0.0028],[9,152,0.0063,0.0027]],"br":[[1,151,0.0062,0.0035],[5,120,0.022,0.0035],[11,115,0.43,0.0035]],"zstd":[[1,138,0.0056,0.0036],[3,141,0.0053,0.003],[19,137,0.012,0.0031]]}},"small":{"bytes":1113,"codecs":{"gzip":[[1,467,0.0098,0.0039],[6,451,0.012,0.0039],[9,450,0.011,0.004]],"br":[[1,460,0.0074,0.005],[5,405,0.024,0.0047],[11,377,1.1,0.0057]],"zstd":[[1,444,0.0063,0.0032],[3,448,0.0056,0.003],[19,440,0.085,0.0032]]}},"html":{"bytes":30790,"codecs":{"gzip":[[1,3529,0.074,0.015],[6,3065,0.1,0.013],[9,3074,0.16,0.013]],"br":[[1,3521,0.032,0.022],[5,2734,0.12,0.02],[11,2438,26,0.022]],"zstd":[[1,3133,0.023,0.016],[3,3110,0.027,0.019],[19,2726,8.3,0.016]]}},"list":{"bytes":102461,"codecs":{"gzip":[[1,24280,0.18,0.063],[6,19071,0.96,0.056],[9,18395,2,0.054]],"br":[[1,22397,0.19,0.13],[5,18238,0.87,0.097],[11,15119,85,0.12]],"zstd":[[1,20610,0.093,0.063],[3,20441,0.12,0.064],[19,16150,27,0.058]]}},"media":{"bytes":204800,"codecs":{"gzip":[[1,204883,2.6,0.043],[6,204883,2.7,0.046],[9,204883,2.6,0.042]],"br":[[1,204805,0.088,0.038],[5,204805,0.21,0.035],[11,204805,31,0.035]],"zstd":[[1,204815,0.057,0.039],[3,204815,0.06,0.038],[19,204815,5.8,0.037]]}}}',
);

const PAYLOADS: [string, string][] = [
  ["tiny", "155 B JSON reply"],
  ["small", "1.1 KB JSON object"],
  ["html", "30 KB HTML page"],
  ["list", "100 KB JSON list"],
  ["media", "200 KB JPEG-like"],
];
const CODECS: [string, string][] = [
  ["gzip", "gzip"],
  ["br", "Brotli"],
  ["zstd", "Zstandard"],
];
const LINKS: [string, number][] = [
  ["1 Mbps · slow mobile", 1e6],
  ["10 Mbps · mobile", 1e7],
  ["100 Mbps · broadband", 1e8],
  ["1 Gbps · office LAN", 1e9],
  ["10 Gbps · datacenter", 1e10],
];
const LEVEL_NAMES = ["fast", "default", "max"];
const PARTS = [
  ["compress", "var(--series-2)"],
  ["transfer", "var(--series-1)"],
  ["decompress", "var(--series-3)"],
];

const time = (ms: number) =>
  ms < 1
    ? `${Number((ms * 1000).toPrecision(2))} µs`
    : `${Number(ms.toPrecision(3))} ms`;
const bytes = (n: number) => `${n.toLocaleString("en-US")} B`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(10.5rem, 1fr)); gap: 0.6rem 1rem; align-items: end; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.2rem; color: var(--muted); }
  select { width: 100%; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .lane { margin: 0 0 0.9rem; }
  .lane p { margin: 0; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 1rem; }
  .name { color: var(--text); font-weight: 600; }
  .total { color: var(--text); font-variant-numeric: tabular-nums; }
  .parts { min-height: 3em; font-variant-numeric: tabular-nums; }
  svg { display: block; width: 100%; height: 1.5rem; margin: 0.35rem 0; shape-rendering: crispEdges; }
  svg * { vector-effect: non-scaling-stroke; }
  .frame { fill: var(--well); stroke: var(--border-strong); stroke-width: 1; }
  .seg { stroke: var(--surface); stroke-width: 1; }
  .key { display: flex; flex-wrap: wrap; gap: 0.2rem 1.1rem; margin: 0; padding-top: 0.8rem; border-top: 1px solid var(--border); color: var(--muted); }
  .key span { display: inline-flex; gap: 0.5rem; align-items: center; }
  .mark { width: 9px; height: 9px; background: var(--c); }
  @media (max-width: 34rem) { .readout { min-height: 7.5em; } .head { min-height: 3em; } .parts { min-height: 4.5em; } }
  @media print { .controls { display: none; } }
`);

const select = (id: string, label: string, options: (string | null)[][]) =>
  `<label>${label}<select data-input="${id}">${options
    .map(([value, text], i) => `<option value="${value ?? i}">${text}</option>`)
    .join("")}</select></label>`;

const lane = (id: string) => `
  <div class="lane" data-lane="${id}">
    <p class="head"><span class="name"></span><span class="total"></span></p>
    <svg viewBox="0 0 1000 20" preserveAspectRatio="none" role="img">
      <rect class="frame" x="0" y="0" width="1000" height="20"/>
      ${PARTS.map(([part, c]) => `<rect class="seg" data-part="${part}" y="0" height="20" style="fill: ${c}"/>`).join("")}
    </svg>
    <p class="parts"></p>
  </div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${select("payload", "Payload", PAYLOADS)}
    ${select("codec", "Codec", CODECS)}
    ${select(
      "level",
      "Level",
      LEVEL_NAMES.map(n => [null, n]),
    )}
    ${select(
      "link",
      "Link",
      LINKS.map(([text]) => [null, text]),
    )}
  </div>
  <p class="readout" role="status"></p>
  ${lane("plain")}${lane("packed")}
  <p class="key">${PARTS.map(([part, c]) => `<span><i class="mark" style="--c: ${c}"></i>${part}</span>`).join("")}</p>`;

class CompressionBudget extends HTMLElement {
  declare inputs: Record<
    "payload" | "codec" | "level" | "link",
    HTMLSelectElement
  >;
  declare lanes: Record<string, HTMLElement>;
  declare readout: HTMLElement;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.inputs = Object.fromEntries(
      [...root.querySelectorAll("select")].map(el => [el.dataset.input, el]),
    );
    this.lanes = Object.fromEntries(
      [...root.querySelectorAll<HTMLElement>(".lane")].map(el => [
        el.dataset.lane,
        el,
      ]),
    );
    this.readout = root.querySelector<HTMLElement>(".readout")!;

    const { payload, codec, level, link } = this.inputs;
    const pick = (field: HTMLSelectElement, name: string, fallback: string) => {
      const wanted = this.getAttribute(name) ?? fallback;
      const valid = [...field.options].some(option => option.value === wanted);
      field.value = valid ? wanted : fallback;
    };
    pick(payload, "payload", "list");
    pick(codec, "codec", "gzip");
    level.value = "1";
    pick(link, "link", "1");
    this.render();
    root.addEventListener("change", () => this.render());
  }

  render() {
    const { payload, codec, level, link } = this.inputs;
    const entry = DATA[payload.value];
    const levels = entry.codecs[codec.value];
    [...level.options].forEach((option, i) => {
      option.textContent = `${LEVEL_NAMES[i]} (${levels[i][0]})`;
    });
    const [lvl, size, c, d] = levels[Number(level.value)];
    const [linkName, bps] = LINKS[Number(link.value)];
    const send = (n: number) => ((n * 8) / bps) * 1000;
    const plain = [0, send(entry.bytes), 0];
    const packed = [c, send(size), d];
    const sum = (parts: number[]) => parts.reduce((a, b) => a + b, 0);
    const scale = 1000 / Math.max(sum(plain), sum(packed));
    const codecName = CODECS.find(([id]) => id === codec.value)![1];

    this.draw("plain", "Sent as is", plain, scale, bytes(entry.bytes));
    this.draw(
      "packed",
      `${codecName} level ${lvl}`,
      packed,
      scale,
      `${bytes(size)} (${(entry.bytes / size).toFixed(2)}×)`,
    );

    const delta = sum(plain) - sum(packed);
    const verdict =
      delta > 0
        ? `compression saves ${time(delta)} (${Math.round((delta / sum(plain)) * 100)}%)`
        : `compression costs ${time(-delta)} more than sending it as is`;
    this.readout.textContent = `${PAYLOADS.find(([id]) => id === payload.value)![1]} over ${linkName.split(" · ")[0]}, ${codecName} level ${lvl}: ${verdict}. The compressed copy is ${bytes(size)}, ${size <= entry.bytes ? `${bytes(entry.bytes - size)} smaller` : `${bytes(size - entry.bytes)} larger`}.`;
  }

  draw(id: string, name: string, parts: number[], scale: number, size: string) {
    const row = this.lanes[id];
    let x = 0;
    row.querySelectorAll(".seg").forEach((seg, i) => {
      const width = parts[i] * scale;
      seg.setAttribute("x", x.toFixed(2));
      seg.setAttribute("width", width.toFixed(2));
      x += width;
    });
    const total = parts.reduce((a, b) => a + b, 0);
    row.querySelector(".name")!.textContent = `${name} · ${size}`;
    row.querySelector(".total")!.textContent = `total ${time(total)}`;
    row.querySelector(".parts")!.textContent = PARTS.map(
      ([part], i) => `${part} ${parts[i] ? time(parts[i]) : "—"}`,
    ).join(" · ");
    row
      .querySelector("svg")!
      .setAttribute("aria-label", `${name}: ${time(total)} in all.`);
  }
}

customElements.define("gr-compression-budget", CompressionBudget);
