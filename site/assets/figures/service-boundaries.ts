/**
 * <gr-service-boundaries> — one checkout, five operations. Cut the list into
 * services and read what the request now costs: network calls, local
 * transactions, availability and latency. A boundary is a labelled line, so
 * nothing depends on color.
 *
 * The numbers match scripts/experiments/microservices.ts: every service is up
 * 99.9% of the time and fails independently, an operation takes 10 ms, and a
 * call between services adds 5 ms. Authoring contract: docs/figures.md.
 */
const OPS = [
  { name: "Look up prices", after: "prices", writes: false },
  { name: "Load cart", after: "cart", writes: false },
  { name: "Reserve stock", after: "stock", writes: true },
  { name: "Create order", after: "order", writes: true },
  { name: "Add loyalty points", writes: true },
];
const AVAILABILITY = 0.999;
const WORK_MS = 10;
const HOP_MS = 5;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); outline: 1px solid var(--accent); outline-offset: -3px; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  label.off { color: var(--muted); cursor: not-allowed; }
  input { accent-color: var(--accent); }
  .stage { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
  ol { list-style: none; margin: 0; padding: 0; }
  .op { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr) 4rem; gap: 0.5rem; padding: 0.4rem 0.5rem; border: solid var(--border-strong); border-width: 0 1px; color: var(--text); }
  li:first-child .op { border-top-width: 1px; }
  li:last-child .op { border-bottom-width: 1px; }
  .kind { color: var(--text-2); text-align: right; }
  .gap { box-sizing: border-box; height: 1.5rem; display: flex; align-items: center; justify-content: center; border: solid var(--border-strong); border-width: 0 1px; color: var(--text); }
  .gap.cut { border-width: 0; border-block: 1px solid var(--border-strong); }
  dl { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.25rem 0.75rem; margin: 0; font-variant-numeric: tabular-nums; }
  dt { margin: 0; }
  dd { margin: 0; color: var(--text); text-align: right; min-width: 6rem; }
  .readout { margin: 1rem 0 0; min-height: 6em; color: var(--text); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const METRICS = [
  ["services", "Services"],
  ["calls", "Network calls in the request"],
  ["transactions", "Local transactions"],
  ["availability", "Request availability"],
  ["down", "Failing, per 30 days"],
  ["latency", "Request latency"],
];

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${OPS.slice(0, -1)
      .map(
        (op, i) =>
          `<button type="button" data-cut="${i}" aria-pressed="false">split after ${op.after}</button>`,
      )
      .join("")}
    <label><input type="checkbox"> points by event</label>
  </div>
  <div class="stage">
    <ol aria-label="Operations of one checkout, grouped by service"></ol>
    <div>
      <dl>${METRICS.map(([key, text]) => `<dt>${text}</dt><dd data-key="${key}"></dd>`).join("")}</dl>
      <p class="readout" role="status"></p>
    </div>
  </div>`;

class ServiceBoundaries extends HTMLElement {
  /** Whether the request is split after each operation but the last. */
  declare cuts: boolean[];
  declare byEvent: boolean;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.cuts = OPS.slice(0, -1).map(() => false);
    this.byEvent = false;

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      const i = Number(button.dataset.cut);
      this.cuts[i] = !this.cuts[i];
      this.render();
    });
    const box = root.querySelector("input")!;
    box.addEventListener("click", event => {
      if (box.getAttribute("aria-disabled") === "true") event.preventDefault();
    });
    box.addEventListener("change", () => {
      this.byEvent = box.checked;
      this.render();
    });
    this.render();
  }

  render() {
    const service = [1];
    for (const cut of this.cuts) service.push(service.at(-1)! + (cut ? 1 : 0));
    const count = service.at(-1)!;
    const pointsApart = this.cuts[3];
    const async = pointsApart && this.byEvent;
    const path = async ? OPS.length - 1 : OPS.length;
    const calls = service[path - 1] - 1;
    const transactions = new Set(service.filter((_, i) => OPS[i].writes)).size;
    const availability = AVAILABILITY ** (calls + 1);
    const minutes = (1 - availability) * 30 * 24 * 60;

    const values = {
      services: count,
      calls,
      transactions,
      availability: `${(availability * 100).toFixed(2)}%`,
      down: `${Math.round(minutes)} min`,
      latency: `${path * WORK_MS + calls * HOP_MS} ms`,
    };
    for (const [key, value] of Object.entries(values))
      (
        this.shadowRoot!.querySelector(`[data-key="${key}"]`) as {
          textContent: string | number | null;
        }
      ).textContent = value;

    this.shadowRoot!.querySelector("ol")!.innerHTML = OPS.map((op, i) => {
      const first = i === 0 || service[i] !== service[i - 1];
      const later = async && i === OPS.length - 1;
      const kind = later ? "later" : op.writes ? "writes" : "reads";
      const row = `<div class="op"><span>${first ? `Service ${service[i]}` : ""}</span><span>${op.name}</span><span class="kind">${kind}</span></div>`;
      if (i === OPS.length - 1) return `<li>${row}</li>`;
      const gap = this.cuts[i]
        ? `<div class="gap cut">${async && i === 3 ? "- - event - -&gt;" : "network call"}</div>`
        : `<div class="gap"></div>`;
      return `<li>${row}${gap}</li>`;
    }).join("");

    this.shadowRoot!.querySelectorAll("button").forEach((button, i) =>
      button.setAttribute("aria-pressed", String(this.cuts[i])),
    );
    const box = this.shadowRoot!.querySelector("input")!;
    box.setAttribute("aria-disabled", String(!pointsApart));
    box.parentElement!.classList.toggle("off", !pointsApart);
    this.shadowRoot!.querySelector(".readout")!.textContent = this.explain(
      count,
      async,
    );
  }

  explain(count: number, async: boolean) {
    if (count === 1)
      return "One service: no network calls, and one local transaction covers stock, order and points.";
    if (this.cuts[2])
      return "Stock and order now commit separately. A failure between the two leaves them disagreeing, so this needs a saga.";
    if (async)
      return "The order commits first and points follow by event. The request no longer waits for the points service, and points arrive late.";
    if (this.cuts[3])
      return "Points commit in a second transaction. If that call fails after the order commits, the order has no points.";
    return `Stock, order and points still share one transaction, but a checkout now needs ${count} services to be up.`;
  }
}

customElements.define("gr-service-boundaries", ServiceBoundaries);
