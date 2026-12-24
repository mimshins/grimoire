/**
 * <gr-tool-exchange> — a tool-calling exchange with failures to switch on. The
 * model's replies are scripted. All payloads share one grid cell, so the panel
 * keeps the height of the tallest one.
 */
type Step = {
  who: string;
  title: string;
  body: string;
  note: string;
  /** Dollars refunded once this step is done. */
  paid?: number;
};

const CALL = `tool call  id: c1
  billing_refund
  {"order_id": "A-812",
   "amount_cents": 500}`;

const ASK: Step = {
  who: "code → model",
  title: "send tools and question",
  body: `tools: orders_get, billing_refund
user: "Refund the $5 shipping
  fee on order A-812."`,
  note: "Your code sends the tool definitions along with the user's message.",
};
const CHOOSE: Step = {
  who: "model → code",
  title: "ask for a tool call",
  body: CALL,
  note: "The model only wrote a request. Nothing has happened to any order.",
};
const CHECK: Step = {
  who: "your code",
  title: "check the call",
  body: `name known?        yes
arguments valid?   yes
user owns A-812?   yes
amount allowed?    yes`,
  note: "Your code checks the name, the arguments, the user's rights and the amount.",
};
const RUN: Step = {
  who: "your code",
  title: "run the refund",
  body: `POST /refunds
key: refund:A-812:shipping
-> 201 refunded`,
  note: "Your code calls the payment service, with a timeout and an idempotency key.",
  paid: 5,
};
const RESULT: Step = {
  who: "code → model",
  title: "send the result back",
  body: `tool result  id: c1
  {"status": "refunded",
   "amount_cents": 500}`,
  note: "The result goes back as a message that names the call it answers.",
};
const ANSWER: Step = {
  who: "model → user",
  title: "answer in words",
  body: `"I refunded the $5 shipping
 fee on order A-812."`,
  note: "The model reads the result and writes the reply the user sees.",
};
const skipped: Step = {
  who: "your code",
  title: "nothing runs",
  body: "(no request leaves your code)",
  note: "A call that fails a check never reaches the payment service.",
};
const again = (note: string): Step => ({
  who: "model → code",
  title: "call again, corrected",
  body: CALL.replace("c1", "c2"),
  note,
});
const error = (text: string, note: string): Step => ({
  who: "code → model",
  title: "send an error result",
  body: `tool result  id: c1  error
  "${text}"`,
  note,
});

const lost = (key: string): Step => ({
  who: "your code",
  title: "run it, reply is lost",
  body: `POST /refunds
${key}
-> timeout after 5 s`,
  note: "The service made the refund, but the reply never arrived, so your code cannot tell.",
  paid: 5,
});
const unsure = error(
  "Timed out. The refund\n   may or may not exist.",
  "An honest error says the outcome is unknown.",
);

const CASES: Record<string, { label: string; steps: Step[] }> = {
  none: {
    label: "no failure",
    steps: [ASK, CHOOSE, CHECK, RUN, RESULT, ANSWER],
  },
  name: {
    label: "invented tool name",
    steps: [
      ASK,
      { ...CHOOSE, body: CALL.replace("billing_refund", "issue_refund") },
      {
        ...CHECK,
        body: "name known?   NO: issue_refund",
        note: "No tool has this name, so your code must not guess what was meant.",
      },
      skipped,
      error(
        "No tool issue_refund. Use\n   orders_get or billing_refund.",
        "The error names the tools that do exist, so the model can recover.",
      ),
      again("The model can now retry with a real tool. Cap these retries."),
    ],
  },
  owner: {
    label: "another user's order",
    steps: [
      {
        ...ASK,
        body: ASK.body.replace("A-812", "B-977"),
        note: "The signed-in user asks about an order that belongs to someone else.",
      },
      { ...CHOOSE, body: CALL.replace("A-812", "B-977") },
      {
        ...CHECK,
        body: `name known?        yes
arguments valid?   yes
user owns B-977?   NO`,
        note: "The call is well formed. Only your own permission check can stop it.",
      },
      skipped,
      error(
        "No order B-977 for this\n   customer.",
        "The error reveals nothing about the other customer.",
      ),
      {
        ...ANSWER,
        body: `"I cannot find order B-977
 on your account."`,
        note: "The model reports the refusal. It could not have talked its way past the check.",
      },
    ],
  },
  twice: {
    label: "timeout, no key",
    steps: [
      ASK,
      CHOOSE,
      CHECK,
      lost("(no idempotency key)"),
      unsure,
      {
        ...again(
          "The model tries again and your code runs it: a second refund.",
        ),
        title: "call again, run again",
        paid: 10,
      },
    ],
  },
  keyed: {
    label: "timeout, with key",
    steps: [
      ASK,
      CHOOSE,
      CHECK,
      lost("key: refund:A-812:shipping"),
      unsure,
      {
        ...again(
          "The retry has a new call id but the same key, so the service returns the first refund.",
        ),
        title: "call again, same key",
      },
    ],
  },
};
const COUNT = 6;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); } .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; } button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; } button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; } .stage { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; align-items: start; }
  ol { list-style: none; margin: 0; padding: 0; } li { min-height: 4.5em; padding: 0.2rem 0.5rem; border: 1px solid transparent; }
  li span { display: block; color: var(--muted); } li.done { color: var(--text); }
  li.now { color: var(--text); border-color: var(--accent); background: var(--accent-wash); } li.later { color: var(--muted); }
  .panel { display: grid; border: 1px solid var(--border); background: var(--well); } pre { grid-area: 1 / 1; margin: 0; padding: 0.6rem; font: inherit; color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; visibility: hidden; }
  pre.on { visibility: visible; } .paid { margin: 0.75rem 0 0; color: var(--text); }
  .readout { margin: 0.5rem 0 0; min-height: 7.5em; color: var(--text); } @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-step="-1">← back</button>
    <button type="button" data-step="1">next →</button>
    <label>failure <select>${Object.entries(CASES)
      .map(([key, value]) => `<option value="${key}">${value.label}</option>`)
      .join("")}</select></label>
  </div>
  <div class="stage">
    <ol aria-label="Messages in order">${"<li></li>".repeat(COUNT)}</ol>
    <div>
      <div class="panel">${Object.entries(CASES)
        .flatMap(([key, value]) =>
          value.steps.map(
            (step, i) =>
              `<pre data-at="${key}-${i}">${step.body.replaceAll("<", "&lt;")}</pre>`,
          ),
        )
        .join("")}</div>
      <p class="paid"></p>
      <p class="readout" role="status"></p>
    </div>
  </div>`;

class ToolExchange extends HTMLElement {
  declare failure: string;
  declare index: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.failure = "none";
    this.index = 0;
    const select = root.querySelector("select")!;
    select.addEventListener("change", () => {
      this.failure = select.value;
      this.render();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.index += Number(button.dataset.step);
      this.render();
    });
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const { steps } = CASES[this.failure];
    root.querySelectorAll("li").forEach((item, i) => {
      const reached = i <= this.index;
      item.className = i === this.index ? "now" : reached ? "done" : "later";
      item.ariaCurrent = i === this.index ? "step" : null;
      item.innerHTML = reached
        ? `<span>${i + 1} · ${steps[i].who}</span>${steps[i].title}`
        : `<span>${i + 1} · not yet</span>…`;
    });
    const at = `${this.failure}-${this.index}`;
    for (const pre of root.querySelectorAll("pre")) {
      pre.classList.toggle("on", pre.dataset.at === at);
    }
    const paid =
      steps.slice(0, this.index + 1).findLast(step => step.paid)?.paid ?? 0;
    root.querySelector(".paid")!.textContent = `money refunded: $${paid}`;
    root.querySelector(".readout")!.textContent =
      `Step ${this.index + 1} of ${COUNT}. ${steps[this.index].note}`;
    for (const button of root.querySelectorAll("button")) {
      const next = this.index + Number(button.dataset.step);
      button.setAttribute("aria-disabled", String(next < 0 || next >= COUNT));
    }
  }
}

customElements.define("gr-tool-exchange", ToolExchange);
