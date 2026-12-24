/**
 * <gr-upload-planner> — plans one upload to Amazon S3 against its documented
 * limits, and shows what one dropped connection costs a single PUT and a
 * multipart upload. Each strip is the object from its first byte to its last;
 * position along it is the primary encoding, and every count is also stated in
 * text.
 *
 * Limits (Amazon S3 User Guide and FAQs, read 2026-11): parts of 5 MiB to
 * 5 GiB, at most 10,000 parts, a single PUT of at most 5 GB. Sizes are binary.
 *
 * Attributes: `object`, `part` (bytes), `failure` (percent sent, 1–100).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, and every part that changes with state has a reserved
 * size, so the figure never shifts.
 */
const MIB = 2 ** 20;
const GIB = 2 ** 30;
const TIB = 2 ** 40;
const MIN_PART = 5 * MIB;
const MAX_PART = 5 * GIB;
const MAX_PARTS = 10_000;
const SINGLE_PUT = 5 * GIB;
const DRAWN_PARTS = 100;
const THINNEST = 16;

const OBJECTS = [
  100 * MIB,
  GIB,
  5 * GIB,
  20 * GIB,
  100 * GIB,
  TIB,
  10 * TIB,
].concat(MAX_PARTS * MAX_PART);
const PARTS = [1, 5, 16, 64, 100, 512, 1024, 5120, 8192].map(n => n * MIB);

const trim = (value: number) => String(Number(value.toFixed(1)));
const size = (bytes: number) =>
  bytes >= TIB
    ? `${trim(bytes / TIB)} TiB`
    : bytes >= GIB
      ? `${trim(bytes / GIB)} GiB`
      : `${trim(bytes / MIB)} MiB`;
const count = (value: number) => value.toLocaleString("en-US");
const plural = (parts: number) =>
  `${count(parts)} part${parts === 1 ? "" : "s"}`;

const INPUTS = [
  { id: "object", label: "Object size", max: OBJECTS.length - 1 },
  { id: "part", label: "Part size", max: PARTS.length - 1 },
  { id: "failure", label: "Connection drops at", max: 100, min: 1 },
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 0.6rem 1.25rem; align-items: end; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.1rem 0.5rem; }
  label span, label output { white-space: nowrap; overflow: hidden; }
  label output { color: var(--text); font-variant-numeric: tabular-nums; }
  input { grid-column: 1 / -1; width: 100%; margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .lane { margin: 0 0 0.9rem; }
  .lane p { margin: 0; }
  .name { color: var(--text); font-weight: 600; }
  .cost { min-height: 3em; }
  svg { display: block; width: 100%; height: 1.75rem; margin: 0.4rem 0; overflow: visible; shape-rendering: crispEdges; }
  svg * { vector-effect: non-scaling-stroke; }
  .frame { fill: var(--well); stroke: var(--border-strong); stroke-width: 1; }
  .kept { fill: var(--series-1); }
  .again { fill: var(--series-2); stroke: var(--text); stroke-width: 2; }
  .edge { stroke: var(--surface); stroke-width: 1; }
  .drop { stroke: var(--text); stroke-width: 2; }
  .cross { stroke: var(--critical); stroke-width: 2; shape-rendering: geometricPrecision; }
  .key { display: flex; flex-wrap: wrap; gap: 0.2rem 1.1rem; margin: 0 0 0.9rem; color: var(--muted); }
  .key span { display: inline-flex; gap: 0.5rem; align-items: center; }
  ul { list-style: none; margin: 0; padding: 0.9rem 0 0; border-top: 1px solid var(--border); display: grid; gap: 0.3rem; font-variant-numeric: tabular-nums; }
  li { display: grid; grid-template-columns: 9px minmax(0, 1fr); gap: 0 0.6rem; align-items: start; min-height: 3em; }
  .mark { flex: none; width: 9px; height: 9px; box-sizing: border-box; background: var(--series-1); }
  li .mark { margin-top: 0.4em; }
  li.bad .mark { background: none; border: 2px solid var(--critical); }
  li.bad .verdict { color: var(--critical); font-weight: 600; }
  .again-mark { background: var(--series-2); border: 2px solid var(--text); }
  .empty-mark { background: var(--well); border: 1px solid var(--border-strong); }
  @media (max-width: 34rem) { .readout { min-height: 7.5em; } .cost { min-height: 4.5em; } li { min-height: 4.5em; } }
  @media print { .controls { display: none; } }
`);

const lane = (id: string, name: string) => `
  <div class="lane"><p class="name">${name}</p>
    <svg data-strip="${id}" viewBox="0 0 1000 20" preserveAspectRatio="none" role="img"></svg>
    <p class="cost" data-cost="${id}"></p></div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${INPUTS.map(
      input => `<label><span>${input.label}</span><output></output>
      <input type="range" data-input="${input.id}" min="${input.min ?? 0}" max="${input.max}" step="1"></label>`,
    ).join("")}
  </div>
  <p class="readout" role="status"></p>
  ${lane("single", "Single PUT")}${lane("multi", "Multipart upload")}
  <p class="key">
    <span><i class="mark"></i>stored by S3, kept</span>
    <span><i class="mark again-mark"></i>sent, then sent again</span>
    <span><i class="mark empty-mark"></i>not sent yet</span>
  </p>
  <ul aria-label="Limits">
    <li data-check="count"><span class="mark" aria-hidden="true"></span><span></span></li>
    <li data-check="part"><span class="mark" aria-hidden="true"></span><span></span></li>
    <li data-check="single"><span class="mark" aria-hidden="true"></span><span></span></li>
  </ul>`;

const FRAME = `<rect class="frame" width="1000" height="20"/>`;
const rect = (name: string, from: number, to: number, pad = 0) =>
  `<rect class="${name}" x="${from.toFixed(2)}" y="${-pad}" width="${Math.max(to - from, 0).toFixed(2)}" height="${20 + 2 * pad}"/>`;

class UploadPlanner extends HTMLElement {
  declare inputs: HTMLInputElement[];
  declare outputs: HTMLOutputElement[];
  declare readout: HTMLElement;
  /** The element with `data-{kind}="{id}"`. */
  declare find: (kind: string, id: string) => Element;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.inputs = [...root.querySelectorAll("input")];
    this.outputs = [...root.querySelectorAll("output")];
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.find = (kind, id) => root.querySelector(`[data-${kind}="${id}"]`)!;

    const nearest = (
      steps: number[],
      wanted: string | null,
      fallback: number,
    ) => {
      const target = Number(wanted) > 0 ? Number(wanted) : fallback;
      const gaps = steps.map(step => Math.abs(Math.log(step / target)));
      return gaps.indexOf(Math.min(...gaps));
    };
    const given = (name: string) => this.getAttribute(name);
    this.inputs[0].value = String(nearest(OBJECTS, given("object"), 20 * GIB));
    this.inputs[1].value = String(nearest(PARTS, given("part"), 64 * MIB));
    this.inputs[2].value = String(
      Math.min(100, Number(given("failure")) || 50),
    );
    this.render("");

    root.addEventListener("input", event => {
      const index = this.inputs.indexOf(event.target as HTMLInputElement);
      if (index < 0) return;
      this.render(`${INPUTS[index].label} set to ${this.label(index)}. `);
    });
  }

  label(index: number) {
    const value = Number(this.inputs[index].value);
    if (index === 2) return `${value}%`;
    return size((index === 0 ? OBJECTS : PARTS)[value]);
  }

  render(lead: string) {
    const object = OBJECTS[Number(this.inputs[0].value)];
    const part = PARTS[Number(this.inputs[1].value)];
    const percent = Number(this.inputs[2].value);
    const parts = Math.ceil(object / part);
    const sent = (object * percent) / 100;
    const failed = Math.min(parts, Math.floor(sent / part) + 1);
    const failedSize = failed === parts ? object - (parts - 1) * part : part;
    const singleOk = object <= SINGLE_PUT;
    const countOk = parts <= MAX_PARTS;
    const tooSmall = parts > 1 && part < MIN_PART;
    const tooLarge = Math.min(part, object) > MAX_PART;
    const multiOk = countOk && !tooSmall && !tooLarge;
    const at = percent * 10;
    const drop = `<line class="drop" x1="${at}" x2="${at}" y1="-4" y2="24"/>`;

    const reason = !countOk
      ? `more than ${count(MAX_PARTS)} parts`
      : tooSmall
        ? "parts under 5 MiB"
        : "parts over 5 GiB";
    const cross = `<line class="cross" x2="1000" y2="20"/><line class="cross" y1="20" x2="1000"/>`;
    this.outputs.forEach((output, i) => (output.textContent = this.label(i)));
    this.outputs[2].textContent += " sent";

    const single = this.find("strip", "single");
    single.innerHTML = singleOk
      ? `${FRAME}${rect("again", 0, at)}${drop}`
      : `${FRAME}${cross}`;
    const singleCost = singleOk
      ? `Restarts from byte 0: the ${size(sent)} already sent are sent again.`
      : `Not possible: ${size(object)} is over the 5 GB limit of one PUT.`;
    single.setAttribute("aria-label", `Single PUT. ${singleCost}`);
    this.find("cost", "single").textContent = singleCost;

    const from = ((failed - 1) / parts) * 1000;
    const start = Math.min(from, 1000 - THINNEST);
    const end = Math.max((failed / parts) * 1000, start + THINNEST);
    const edges =
      parts <= DRAWN_PARTS
        ? Array.from({ length: parts - 1 }, (_, i) => {
            const x = (((i + 1) / parts) * 1000).toFixed(2);
            return `<line class="edge" x1="${x}" x2="${x}" y2="20"/>`;
          }).join("")
        : "";
    const multi = this.find("strip", "multi");
    multi.innerHTML = multiOk
      ? `${FRAME}${rect("kept", 0, from)}${edges}${rect("again", start, end, 3)}${drop}`
      : `${FRAME}${cross}`;
    const thin = parts > DRAWN_PARTS ? " Parts are too thin to draw." : "";
    const multiCost = multiOk
      ? `${count(failed - 1)} of ${plural(parts)} kept; only part ${count(failed)} is sent again: at most ${size(failedSize)}.${thin}`
      : `Not possible: S3 refuses ${reason}.`;
    multi.setAttribute("aria-label", `Multipart upload. ${multiCost}`);
    this.find("cost", "multi").textContent = multiCost;

    const check = (
      id: string,
      ok: boolean,
      text: string,
      bad = "breaks a limit",
    ) => {
      const row = this.find("check", id);
      row.classList.toggle("bad", !ok);
      row.lastElementChild!.innerHTML = `<span class="verdict">${ok ? "ok" : bad}</span> — ${text}`;
    };
    check(
      "count",
      countOk,
      `${plural(parts)}; S3 allows at most ${count(MAX_PARTS)} per upload.`,
    );
    check(
      "part",
      !tooSmall && !tooLarge,
      tooSmall
        ? `${size(part)} is under the 5 MiB minimum for every part but the last.`
        : tooLarge
          ? `${size(part)} parts are over the 5 GiB maximum.`
          : `${size(Math.min(part, object))} parts are inside 5 MiB to 5 GiB.`,
    );
    check(
      "single",
      singleOk,
      singleOk
        ? `${size(object)} fits in a single PUT (at most 5 GB).`
        : `a single PUT holds at most 5 GB; ${size(object)} needs multipart.`,
      "not allowed",
    );

    const plan = `${size(object)} in ${size(part)} parts is ${plural(parts)}`;
    const other = singleOk
      ? ` and ${size(sent)} with a single PUT.`
      : "; a single PUT is not possible at this size.";
    const verdict = multiOk
      ? `A drop at ${percent}% costs at most ${size(failedSize)} with multipart${other}`
      : `S3 refuses this multipart plan: ${reason}. Change the part size.`;
    this.readout.textContent = `${lead}${plan}. ${verdict}`;
  }
}

customElements.define("gr-upload-planner", UploadPlanner);
