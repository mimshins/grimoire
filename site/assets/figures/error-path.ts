/**
 * <gr-error-path> — one order request, one failure, and a choice of policy at
 * each of three layers. It shows what the user sees, what the log holds, and
 * what data stays behind. A rule-based toy: nothing runs and nothing is measured.
 *
 * Every slot holds all its possible texts in one grid cell and shows one of them,
 * so the figure has the size of its largest state at any width.
 * Authoring contract for interactive figures: docs/figures.md.
 */
const CHOICES = {
  failure: {
    declined: "card declined",
    save: "database refuses the save",
    bug: "bug after the charge",
  },
  client: { pass: "pass it up", wrap: "add context", swallow: "swallow it" },
  service: {
    pass: "pass it up",
    undo: "undo, pass it up",
    log: "log, pass it up",
    swallow: "log, carry on",
  },
  boundary: {
    translate: "translate it",
    raw: "send it raw",
    none: "no boundary",
  },
};

type Key = keyof typeof CHOICES;
type State = { [K in Key]: keyof (typeof CHOICES)[K] };

const LABELS: Record<Key, string> = {
  failure: "Failure",
  client: "Lowest layer",
  service: "Order service",
  boundary: "Handler",
};
const SLOTS = {
  boundary: "Request handler",
  service: "Order service",
  client: "Lowest layer",
  user: "The user sees",
  log: "The log holds",
  data: "The data left behind",
  status: "",
};
type Slot = keyof typeof SLOTS;

const RAISED = {
  declined: "card declined",
  save: "connection refused 10.0.4.7",
  bug: "TypeError: no property 'total'",
};
const CONTEXT = {
  declined: "charge card, order 81",
  save: "save order 81",
  bug: "",
};

function run({ failure, client, service, boundary }: State) {
  const bug = failure === "bug";
  const lowest = failure === "save" ? "Order store" : "Payment client";
  let message = RAISED[failure];
  let charged = failure !== "declined";
  let held = true;
  let saved = false;
  let blankTotal = false;
  let stoppedIn = "";
  const log: string[] = [];
  const view = {} as Record<Slot, string>;

  view.client = bug
    ? "Payment client and order store: no error here."
    : `${lowest} throws “${message}”. `;
  if (!bug && client === "pass") view.client += "It passes it up unchanged.";
  if (!bug && client === "wrap") {
    message = `${CONTEXT[failure]}: ${message}`;
    view.client += `It adds “${CONTEXT[failure]}”.`;
  }
  if (!bug && client === "swallow") {
    view.client += "It catches it and returns as if all went well.";
    stoppedIn = lowest.toLowerCase();
    // The service goes on to its next step.
    saved = failure === "declined";
    view.service = "Sees no error. Finishes the order.";
  } else {
    const start = bug
      ? "Its own code throws after the charge. "
      : "Gets the error. ";
    if (service === "pass") view.service = `${start}Passes it up.`;
    if (service === "undo") {
      view.service = `${start}Releases the stock${charged ? ", refunds the card" : ""}, passes it up.`;
      held = false;
      if (charged) charged = false;
    }
    if (service === "log") {
      view.service = `${start}Logs it, passes it up.`;
      log.push(`order service: ${message}`);
    }
    if (service === "swallow") {
      view.service = `${start}Logs it and carries on.`;
      log.push(`order service: ${message} (ignored)`);
      stoppedIn = "order service";
      saved = failure !== "save";
      blankTotal = bug;
    }
  }

  let user = "“Order confirmed.”";
  if (stoppedIn) view.boundary = "Gets no error. Answers success.";
  else if (boundary === "translate") {
    view.boundary = "Catches it, logs it once, picks a safe answer.";
    user =
      failure === "declined"
        ? "“Your card was declined. Try another card.”"
        : "“Something went wrong on our side. Reference r-81.”";
    log.push(
      `request r-81: ${message}${failure === "declined" ? "" : " (with stack trace)"}`,
    );
  } else if (boundary === "raw") {
    view.boundary = "Puts the error text in the response.";
    user = `“${message}”`;
  } else {
    view.boundary = "Nothing catches it. In this model, the process exits.";
    user = "A dropped connection and no answer.";
    log.push(`runtime, no request id: ${message}`);
  }
  view.user = user;
  view.log = log.join("\n") || "Nothing about this request.";

  const order = blankTotal
    ? "saved with no total"
    : saved
      ? "saved"
      : "missing";
  const card: string = charged
    ? "charged"
    : failure === "declined"
      ? "not charged"
      : "refunded";
  // A saved order must be paid and complete. No order must leave nothing behind.
  const consistent = saved ? charged && !blankTotal : !charged && !held;
  view.data = `Stock: ${held ? "held" : "released"}\nCard: ${card}\nOrder: ${order}\n${consistent ? "Consistent." : "Inconsistent: needs repair."}`;

  const fate = stoppedIn
    ? `The error stopped in the ${stoppedIn}, so the user is told the order worked.`
    : boundary === "none"
      ? "The error escaped, so every other request in the process is cut off too."
      : "The error reached the handler.";
  view.status = `${fate} The data is ${consistent ? "consistent" : "inconsistent"}.`;
  return { view, stoppedIn, lowest };
}

/** Every text a slot can show, so that the slot can reserve the largest one. */
function variants() {
  const all = {} as Record<Slot, Set<string>>;
  for (const slot of Object.keys(SLOTS) as Slot[]) all[slot] = new Set();
  const keys = (key: Key) => Object.keys(CHOICES[key]);
  for (const failure of keys("failure"))
    for (const client of keys("client"))
      for (const service of keys("service"))
        for (const boundary of keys("boundary")) {
          const { view } = run({
            failure,
            client,
            service,
            boundary,
          } as State);
          for (const slot of Object.keys(view) as Slot[])
            all[slot].add(view[slot]);
        }
  return all;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); gap: 0.6rem 0.75rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.25rem; }
  select { width: 100%; }
  select[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .box { border: 1px solid var(--border-strong); padding: 0.5rem 0.65rem; min-width: 0; }
  .name { margin: 0 0 0.2rem; color: var(--muted); text-transform: uppercase; }
  .slot { display: grid; margin: 0; color: var(--text); white-space: pre-line; overflow-wrap: anywhere; }
  .slot > span { grid-area: 1 / 1; visibility: hidden; }
  .slot > span.on { visibility: visible; }
  .layers { display: grid; gap: 0.35rem; margin-bottom: 0.9rem; }
  .layers .box:nth-child(2) { margin-left: 0.75rem; }
  .layers .box:nth-child(3) { margin-left: 1.5rem; }
  .ends { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 0.5rem; margin-bottom: 0.9rem; }
  @media print { .controls { display: none; } }
`);

class ErrorPath extends HTMLElement {
  declare state: State;
  declare slots_: Record<Slot, HTMLElement>;
  declare selects: Record<Key, HTMLSelectElement>;
  declare clientName: HTMLElement;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    const all = variants();
    const slot = (name: Slot) =>
      `<p class="slot" data-slot="${name}">${[...all[name]].map(text => `<span>${text}</span>`).join("")}</p>`;
    const box = (name: Slot) =>
      `<div class="box"><p class="name" data-name="${name}">${SLOTS[name]}</p>${slot(name)}</div>`;
    const picker = (key: Key) =>
      `<label>${LABELS[key]}<select data-key="${key}">${Object.entries(
        CHOICES[key],
      )
        .map(([value, text]) => `<option value="${value}">${text}</option>`)
        .join("")}</select></label>`;
    root.innerHTML = `
      <div class="controls" role="group" aria-label="Figure controls">${(Object.keys(CHOICES) as Key[]).map(picker).join("")}</div>
      <div class="layers">${box("boundary")}${box("service")}${box("client")}</div>
      <div class="ends">${box("user")}${box("log")}${box("data")}</div>
      <div role="status">${slot("status")}</div>`;

    this.slots_ = {} as Record<Slot, HTMLElement>;
    for (const name of Object.keys(SLOTS) as Slot[])
      this.slots_[name] = root.querySelector(`[data-slot="${name}"]`)!;
    this.selects = {} as Record<Key, HTMLSelectElement>;
    for (const key of Object.keys(CHOICES) as Key[])
      this.selects[key] = root.querySelector(`[data-key="${key}"]`)!;
    this.clientName = root.querySelector('[data-name="client"]')!;

    const attribute = (key: Key, fallback: string) => {
      const value = this.getAttribute(key) ?? "";
      return Object.hasOwn(CHOICES[key], value) ? value : fallback;
    };
    this.state = {
      failure: attribute("failure", "save"),
      client: attribute("client", "pass"),
      service: attribute("service", "pass"),
      boundary: attribute("boundary", "translate"),
    } as State;
    this.render();

    root.addEventListener("change", event => {
      const select = event.target as HTMLSelectElement;
      if (select.getAttribute("aria-disabled") !== "true")
        this.state = { ...this.state, [select.dataset.key!]: select.value };
      this.render();
    });
  }

  render() {
    const { view, stoppedIn, lowest } = run(this.state);
    for (const name of Object.keys(SLOTS) as Slot[])
      for (const span of this.slots_[name].children as Iterable<HTMLElement>)
        span.classList.toggle("on", span.textContent === view[name]);
    const bug = this.state.failure === "bug";
    this.clientName.textContent = bug ? "Lowest layer" : lowest;
    const idle: Record<Key, boolean> = {
      failure: false,
      client: bug,
      service: !bug && this.state.client === "swallow",
      boundary: stoppedIn !== "",
    };
    for (const key of Object.keys(CHOICES) as Key[]) {
      this.selects[key].value = this.state[key];
      this.selects[key].setAttribute("aria-disabled", String(idle[key]));
    }
  }
}

customElements.define("gr-error-path", ErrorPath);
