/**
 * <gr-response-faults> — damage one field of an API response and run the same
 * five steps on it twice: once after a type assertion and once after a parse.
 * The steps really run, so a crash or a wrong value is what JavaScript does.
 * A value is "wrong" when it differs from the value for the undamaged response.
 *
 * Attributes: `field` (total, customer, id), `fault` (none, missing, null,
 * wrong-type, extra). Authoring contract: docs/figures.md.
 */
type Field = "total" | "customer" | "id";
type Fault = "none" | "missing" | "null" | "wrong-type" | "extra";
type Order = { id: string; customer: { name: string }; total: number };
type Outcome = {
  kind: "ok" | "wrong" | "crash" | "stop" | "skip";
  value: string;
};

const GOOD: Order = { id: "o-17", customer: { name: "Ada" }, total: 40 };
const WRONG_TYPE = { id: 17, customer: "Ada", total: "40" };
const FIELDS: Record<Field, string> = {
  total: "total",
  customer: "customer",
  id: "id",
};
const FAULTS: Record<Fault, string> = {
  none: "no fault",
  missing: "missing",
  null: "null",
  "wrong-type": "wrong type",
  extra: "extra field",
};
const STEPS = [
  "read the body",
  "cache.set(o.id, o)",
  '"Hi " + o.customer.name',
  '"Pay " + (o.total + 5)',
  '"Paid " + cache.get("o-17").total',
];

function body(field: Field, fault: Fault): Record<string, unknown> {
  const data: Record<string, unknown> = { ...GOOD };
  if (fault === "missing") delete data[field];
  if (fault === "null") data[field] = null;
  if (fault === "wrong-type") data[field] = WRONG_TYPE[field];
  if (fault === "extra") data["coupon"] = "X1";
  return data;
}

/** Returns a copy with only the known fields, or the name of the bad one. */
function parse(data: Record<string, unknown>): Order | string {
  const { id, customer, total } = data;
  if (typeof id !== "string") return "id";
  const name = (customer as { name?: unknown } | null | undefined)?.name;
  if (typeof name !== "string") return "customer";
  if (typeof total !== "number") return "total";
  return { id, customer: { name }, total };
}

/** The four steps that use the order. The cast is the point of the figure. */
function run(order: Order): Outcome[] {
  const cache = new Map<string, Order>();
  const steps: (() => string)[] = [
    () => {
      cache.set(order.id, order);
      return `key ${order.id}`;
    },
    () => "Hi " + order.customer.name,
    () => "Pay " + (order.total + 5),
    () => "Paid " + cache.get("o-17")!.total,
  ];
  const done: Outcome[] = [];
  for (const step of steps) {
    if (done.at(-1)?.kind === "crash" || done.at(-1)?.kind === "skip") {
      done.push({ kind: "skip", value: "" });
      continue;
    }
    try {
      done.push({ kind: "ok", value: step() });
    } catch {
      done.push({ kind: "crash", value: "TypeError" });
    }
  }
  return done;
}

const BASELINE = run(GOOD);
const WORDS = {
  ok: "ok",
  wrong: "wrong",
  crash: "crash",
  stop: "rejected",
  skip: "not run",
};

function columns(
  field: Field,
  fault: Fault,
): { cast: Outcome[]; parsed: Outcome[] } {
  const data = body(field, fault);
  const cast: Outcome[] = [
    { kind: "ok", value: "as Order" },
    ...run(data as Order).map((outcome, i): Outcome =>
      outcome.kind === "ok" && outcome.value !== BASELINE[i]!.value
        ? { kind: "wrong", value: outcome.value }
        : outcome,
    ),
  ];
  const order = parse(data);
  const parsed: Outcome[] =
    typeof order === "string"
      ? [
          { kind: "stop", value: `bad ${order}` },
          ...STEPS.slice(1).map((): Outcome => ({ kind: "skip", value: "" })),
        ]
      : [{ kind: "ok", value: "parsed" }, ...run(order)];
  return { cast, parsed };
}

function sentence(field: Field, fault: Fault, cast: Outcome[]): string {
  if (fault === "none")
    return "The response is correct, so both columns run every step.";
  if (fault === "extra")
    return "An extra field breaks neither column. The parse also drops it from the copy it returns.";
  const crash = cast.findIndex(outcome => outcome.kind === "crash");
  const wrong = cast.filter(outcome => outcome.kind === "wrong").length;
  const values = `${wrong} wrong ${wrong === 1 ? "value" : "values"}`;
  let first: string;
  if (crash > 0)
    first = `With the cast, step ${crash + 1} crashes, ${crash} steps after the bad data arrived${wrong ? `, and ${values} came first` : ""}.`;
  else if (wrong)
    first = `With the cast nothing crashes, but the program produces ${values}.`;
  else
    first =
      "With the cast nothing looks wrong yet, because no step here shows it.";
  return `${first} The parse stops at step 1 and names ${field}.`;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  select[aria-disabled="true"] { opacity: 0.45; }
  pre { margin: 0 0 0.9rem; padding: 0.6rem 0.75rem; min-height: 9em; font: inherit; color: var(--text); border: 1px solid var(--border); overflow-x: auto; }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 0.7rem; }
  th, td { padding: 0.3rem 0.35rem; text-align: left; vertical-align: top; border: 1px solid var(--border); overflow-wrap: anywhere; }
  thead th { color: var(--text); font-weight: 600; }
  th:first-child { width: 40%; }
  tbody th { font-weight: 400; }
  td div { height: 4.5em; color: var(--text); }
  td b { display: block; font-weight: 600; }
  td[data-kind="crash"] { outline: 2px solid var(--critical); outline-offset: -3px; }
  td[data-kind="wrong"] { outline: 2px dashed var(--warning); outline-offset: -3px; }
  td[data-kind="stop"] { outline: 2px solid var(--accent); outline-offset: -3px; }
  td[data-kind="skip"] div { color: var(--muted); }
  .readout { margin: 0.9rem 0 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const options = (entries: Record<string, string>) =>
  Object.entries(entries)
    .map(([value, text]) => `<option value="${value}">${text}</option>`)
    .join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>field <select name="field">${options(FIELDS)}</select></label>
    <label>fault <select name="fault">${options(FAULTS)}</select></label>
  </div>
  <pre aria-label="Response body"></pre>
  <table>
    <thead><tr><th scope="col">step</th><th scope="col">cast with as</th><th scope="col">parse first</th></tr></thead>
    <tbody>${STEPS.map((step, i) => `<tr><th scope="row">${i + 1}. ${step}</th><td><div></div></td><td><div></div></td></tr>`).join("")}</tbody>
  </table>
  <p class="readout" role="status"></p>`;

class ResponseFaults extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const field = root.querySelector<HTMLSelectElement>('[name="field"]')!;
    const fault = root.querySelector<HTMLSelectElement>('[name="fault"]')!;
    const asked = this.getAttribute("field") ?? "";
    field.value = Object.hasOwn(FIELDS, asked) ? asked : "total";
    const wanted = this.getAttribute("fault") ?? "";
    fault.value = Object.hasOwn(FAULTS, wanted) ? wanted : "null";
    const render = () => this.render(field, fault);
    root.addEventListener("change", render);
    render();
  }

  render(fieldSelect: HTMLSelectElement, faultSelect: HTMLSelectElement) {
    const root = this.shadowRoot!;
    const field = fieldSelect.value as Field;
    const fault = faultSelect.value as Fault;
    fieldSelect.setAttribute(
      "aria-disabled",
      String(fault === "none" || fault === "extra"),
    );
    const lines = Object.entries(body(field, fault)).map(
      ([key, value]) => `  "${key}": ${JSON.stringify(value)}`,
    );
    root.querySelector("pre")!.textContent = `{\n${lines.join(",\n")}\n}`;
    const { cast, parsed } = columns(field, fault);
    root.querySelectorAll("tbody tr").forEach((row, i) => {
      row.querySelectorAll("td").forEach((cell, column) => {
        const outcome = (column === 0 ? cast : parsed)[i]!;
        cell.dataset["kind"] = outcome.kind;
        const word = document.createElement("b");
        word.textContent = WORDS[outcome.kind];
        cell.firstElementChild!.replaceChildren(word, outcome.value);
      });
    });
    root.querySelector(".readout")!.textContent = sentence(field, fault, cast);
  }
}

customElements.define("gr-response-faults", ResponseFaults);
