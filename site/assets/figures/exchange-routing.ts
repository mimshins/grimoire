/**
 * <gr-exchange-routing> — publish a routing key through a direct, topic, or
 * fanout exchange with editable bindings, and see which queues get a copy.
 *
 * Controls sit in one bar at the top. Every queue has a row from the start and
 * the readout reserves its tallest message, so the figure never changes size.
 */
type Kind = "direct" | "topic" | "fanout";

const QUEUES = ["billing", "shipping", "audit"];
const DEFAULT_BINDINGS = ["order.paid", "order.paid, order.shipped", "#"];
const DEFAULT_KEY = "order.paid";

/** AMQP topic match: `*` is exactly one word, `#` is zero or more words. */
function topicMatches(pattern: string[], key: string[]): boolean {
  if (pattern.length === 0) return key.length === 0;
  const [head, ...rest] = pattern;
  if (head === "#") {
    return (
      topicMatches(rest, key) ||
      (key.length > 0 && topicMatches(pattern, key.slice(1)))
    );
  }
  return (
    key.length > 0 &&
    (head === "*" || head === key[0]) &&
    topicMatches(rest, key.slice(1))
  );
}

function matches(kind: Kind, binding: string, key: string) {
  if (kind === "fanout") return true;
  if (kind === "direct") return binding === key;
  return topicMatches(words(binding), words(key));
}

/** As the broker does: an empty key has no words, not one empty word. */
function words(key: string) {
  return key === "" ? [] : key.split(".");
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; gap: 0.6rem; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .row { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; }
  label { display: flex; gap: 0.4rem; align-items: center; min-width: 0; }
  .bind { flex: 1 1 14rem; }
  .bind span { flex: none; width: 8ch; }
  input[type="text"] { flex: 1; min-width: 0; width: 12ch; font: 0.75rem var(--font-mono); padding: 0.3rem 0.45rem; color: var(--text); background: var(--surface); border: 1px solid var(--border-strong); border-radius: 4px; }
  input[type="checkbox"] { accent-color: var(--accent); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  ul { list-style: none; margin: 0 0 0.8rem; padding: 0; display: grid; gap: 0.35rem; }
  li { display: grid; grid-template-columns: 8ch minmax(0, 1fr) 10ch; gap: 0.6rem; align-items: center; padding: 0.35rem 0.5rem; border: 1px dashed var(--border-strong); }
  li.hit { border: 1px solid var(--accent); }
  .name { color: var(--text); }
  .why { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .count { text-align: right; color: var(--text); font-variant-numeric: tabular-nums; }
  .readout { margin: 0; min-height: 6em; color: var(--text); overflow-wrap: anywhere; }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <div class="row">
      <label>exchange <select><option>topic</option><option>direct</option><option>fanout</option></select></label>
      <label>routing key <input type="text" name="key" maxlength="40" spellcheck="false" autocapitalize="off"></label>
    </div>
    <div class="row">
      ${QUEUES.map((queue, i) => `<label class="bind"><span>${queue}</span><input type="text" name="bind" data-queue="${i}" maxlength="60" spellcheck="false" autocapitalize="off" aria-label="Binding keys of ${queue}, separated by commas"></label>`).join("")}
    </div>
    <div class="row">
      <button type="button" data-action="publish">publish</button>
      <button type="button" data-action="reset">reset</button>
      <label><input type="checkbox"> mandatory</label>
    </div>
  </div>
  <ul aria-label="Queues">
    ${QUEUES.map(queue => `<li><span class="name">${queue}</span><span class="why"></span><span class="count"></span></li>`).join("")}
  </ul>
  <p class="readout" role="status"></p>`;

class ExchangeRouting extends HTMLElement {
  declare kind: HTMLSelectElement;
  declare key: HTMLInputElement;
  declare binds: HTMLInputElement[];
  declare mandatory: HTMLInputElement;
  declare rows: HTMLLIElement[];
  declare readout: HTMLElement;
  /** Copies each queue holds. */
  declare held: number[];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.kind = root.querySelector("select")!;
    this.key = root.querySelector<HTMLInputElement>('[name="key"]')!;
    this.binds = [...root.querySelectorAll<HTMLInputElement>('[name="bind"]')];
    this.mandatory = root.querySelector<HTMLInputElement>('[type="checkbox"]')!;
    this.rows = [...root.querySelectorAll("li")];
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.reset();

    root.addEventListener("click", event => {
      const action = (event.target as Element).closest("button")?.dataset
        .action;
      if (action === "publish") this.publish();
      if (action === "reset") this.reset();
    });
    root.addEventListener("keydown", event => {
      const enter = (event as KeyboardEvent).key === "Enter";
      if (enter && (event.target as Element).matches('[type="text"]')) {
        this.publish();
      }
    });
    root.addEventListener("input", event => {
      if (event.target === this.mandatory) return;
      this.render(
        this.binds.map(() => "not published yet"),
        [],
      );
      this.readout.textContent =
        "The topology or the key changed. Press publish to route a message.";
    });
  }

  reset() {
    this.kind.value = "topic";
    this.key.value = DEFAULT_KEY;
    this.mandatory.checked = false;
    this.binds.forEach((input, i) => (input.value = DEFAULT_BINDINGS[i]));
    this.held = QUEUES.map(() => 0);
    this.render(
      this.binds.map(() => "not published yet"),
      [],
    );
    this.readout.textContent =
      "Press publish to send one message to the exchange.";
  }

  publish() {
    const kind = this.kind.value as Kind;
    const key = this.key.value.trim();
    const hits: number[] = [];
    const why = this.binds.map((input, i) => {
      const bindings = input.value
        .split(",")
        .map(part => part.trim())
        .filter(Boolean);
      if (bindings.length === 0) return "no binding";
      const found = bindings.filter(binding => matches(kind, binding, key));
      if (found.length === 0) return "no binding matches";
      hits.push(i);
      this.held[i]++;
      if (kind === "fanout") return "bound, key ignored";
      return `matched ${found.join(" and ")}`;
    });
    this.render(why, hits);

    const names = hits.map(i => QUEUES[i]).join(", ");
    if (hits.length > 0) {
      this.readout.textContent = `The ${kind} exchange routed “${key}” to ${hits.length} of 3 queues: ${names}. Each got one copy.`;
    } else if (this.mandatory.checked) {
      this.readout.textContent = `No queue matched “${key}”. The message is mandatory, so the broker returns it to the publisher.`;
    } else {
      this.readout.textContent = `No queue matched “${key}”. The broker discards the message, and the publisher gets no error.`;
    }
  }

  render(why: string[], hits: number[]) {
    this.rows.forEach((row, i) => {
      const [, reason, count] = row.children;
      reason.textContent = why[i];
      (reason as HTMLElement).title = why[i];
      count.textContent = `${this.held[i]} ${this.held[i] === 1 ? "copy" : "copies"}`;
      row.classList.toggle("hit", hits.includes(i));
    });
  }
}

customElements.define("gr-exchange-routing", ExchangeRouting);
