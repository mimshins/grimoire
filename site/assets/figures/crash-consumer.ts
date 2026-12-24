/**
 * <gr-crash-consumer> — one "order paid" message that must add 50 loyalty
 * points and send one email. The reader picks how the consumer is written,
 * where its first run crashes, and whether the email provider checks an
 * idempotency key. The two deliveries are listed step by step, then the
 * points and the emails that resulted.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; both deliveries always have five rows and the readout
 * reserves its tallest message, so the figure never shifts.
 */
type Design = "none" | "keyed" | "inbox" | "kafka";
/** An element that is handed a number to show. */
type TextSink = { textContent: string | number };

const DESIGNS: Record<Design, [label: string, steps: string[]]> = {
  none: ["no protection", ["add 50 points", "send email", "ack"]],
  keyed: [
    "1: keyed write",
    ["insert grant for order 7", "send email", "mark email sent", "ack"],
  ],
  inbox: [
    "2: inbox",
    ["record id, add 50", "send email", "mark email sent", "ack"],
  ],
  kafka: [
    "3: Kafka transaction",
    ["produce points record", "send email", "commit record, offset"],
  ],
};
const CRASHES = [
  ["never", "never"],
  ["0", "before the write"],
  ["1", "before the email"],
  ["2", "after the email"],
];
const ROWS = 5;

function run(design: Design, crash: string, keyed: boolean) {
  const steps = DESIGNS[design][1];
  const at = crash === "never" ? steps.length : Number(crash);
  const first = steps.slice(0, at).map(text => [text, "ok"]);
  let points = at > 0 ? 50 : 0;
  let emails = at > 1 ? 1 : 0;
  // A Kafka transaction that never commits hides what it produced.
  if (design === "kafka" && at < steps.length) points = 0;
  if (crash === "never") return { first, second: [], points, emails };
  first.push(["✕ consumer crashes", "crash"]);

  const written = points > 0;
  const second = steps.map(text => [text, "ok"]);
  if (written && design === "keyed")
    second[0] = ["grant exists: skipped", "skip"];
  else if (written && design === "inbox")
    second[0] = ["id seen: skipped", "skip"];
  else points += 50;
  if (emails && keyed) second[1] = ["same key: not resent", "skip"];
  else emails += 1;
  return { first, second, points, emails };
}

function sentence(
  design: Design,
  crash: string,
  result: ReturnType<typeof run>,
) {
  const { points, emails } = result;
  const outcome = `The customer has ${points} points and ${emails} email${emails === 1 ? "" : "s"}.`;
  if (crash === "never")
    return `One delivery, no crash. ${outcome} Exactly what was wanted.`;
  const wrong = [];
  if (points > 50) wrong.push("the points were credited twice");
  if (emails > 1) wrong.push("the email went out twice");
  const verdict = wrong.length
    ? `Wrong: ${wrong.join(" and ")}.`
    : "Exactly what was wanted.";
  const aborted =
    design === "kafka" ? " The unfinished transaction was aborted." : "";
  return `The broker got no acknowledgement, so it delivered again.${aborted} ${outcome} ${verdict}`;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { margin: 0; accent-color: var(--accent); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .lanes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; }
  .lane { border: 1px solid var(--border); padding: 0.6rem 0.7rem; min-width: 0; }
  h4 { margin: 0 0 0.5rem; font: 600 0.6875rem/1.4 var(--font-mono); letter-spacing: 0.06em; text-transform: uppercase; color: var(--text); }
  ol { list-style: none; margin: 0; padding: 0; }
  li { display: flex; gap: 0.5rem; align-items: center; height: 3em; }
  li.blank { visibility: hidden; }
  .mark { flex: none; box-sizing: border-box; width: 10px; height: 10px; border: 1px solid var(--border-strong); }
  li.ok, li.crash { color: var(--text); }
  li.ok .mark { background: var(--series-1); border-color: var(--series-1); }
  li.crash { font-weight: 600; }
  li.crash .mark { border: 2px solid var(--critical); }
  li.skip .mark { border-style: dashed; }
  dl { display: flex; flex-wrap: wrap; gap: 0.3rem 2rem; margin: 0.9rem 0 0; }
  dl div { display: flex; gap: 0.5rem; min-width: 16rem; }
  dt { color: var(--muted); }
  dd { margin: 0; color: var(--text); font-weight: 600; }
  @media (max-width: 34rem) { .readout { min-height: 9em; } .lanes { gap: 0.5rem; } .lane { padding: 0.5rem; } }
  @media print { .controls { display: none; } }
`);

const lane = (title: string) =>
  `<section class="lane" aria-label="${title}"><h4>${title}</h4><ol>${'<li><span class="mark"></span><span></span></li>'.repeat(ROWS)}</ol></section>`;

class CrashConsumer extends HTMLElement {
  declare design: HTMLSelectElement;
  declare crash: HTMLSelectElement;
  declare key: HTMLInputElement;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    const options = Object.entries(DESIGNS)
      .map(([value, [text]]) => `<option value="${value}">${text}</option>`)
      .join("");
    const crashes = CRASHES.map(
      ([value, text]) => `<option value="${value}">${text}</option>`,
    ).join("");
    root.innerHTML = `
      <div class="controls" role="group" aria-label="Figure controls">
        <label>consumer <select name="design">${options}</select></label>
        <label>crash <select name="crash">${crashes}</select></label>
        <label><input type="checkbox"> provider checks a key</label>
      </div>
      <p class="readout" role="status"></p>
      <div class="lanes">${lane("first delivery")}${lane("second delivery")}</div>
      <dl>
        <div><dt>points (want 50)</dt><dd data-k="points"></dd></div>
        <div><dt>emails (want 1)</dt><dd data-k="emails"></dd></div>
      </dl>`;
    this.design = root.querySelector<HTMLSelectElement>('[name="design"]')!;
    this.crash = root.querySelector<HTMLSelectElement>('[name="crash"]')!;
    this.key = root.querySelector("input")!;
    this.crash.value = "2";
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const design = this.design.value as Design;
    const crash = this.crash.value;
    const result = run(design, crash, this.key.checked);
    root.querySelectorAll(".lane").forEach((el, i) => {
      const rows = [result.first, result.second][i];
      el.querySelectorAll("li").forEach((li, r) => {
        const [text, kind] = rows[r] ?? ["", "blank"];
        li.className = kind;
        li.lastElementChild!.textContent = text;
      });
    });
    (root.querySelector('[data-k="points"]') as TextSink).textContent =
      result.points;
    (root.querySelector('[data-k="emails"]') as TextSink).textContent =
      result.emails;
    root.querySelector(".readout")!.textContent = sentence(
      design,
      crash,
      result,
    );
  }
}

customElements.define("gr-crash-consumer", CrashConsumer);
