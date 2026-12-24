/**
 * <gr-mcp-exchange> — one tool use over MCP 2026-07-28, ten steps, with what
 * the model sees kept apart from what the client and server send each other.
 * The messages are written for this entry, and some headers and fields
 * (`_meta`, `jsonrpc`) are abbreviated or left out. Every
 * state is stacked in the same grid cell, so the figure is always as large as
 * its largest state.
 *
 * Attributes: none. Authoring contract for interactive figures:
 * docs/figures.md.
 */
type Step = { wire: string; says: string };

const META = `"_meta": {…version, capabilities…}`;

const STEPS: Step[] = [
  {
    wire: `client → server   (optional)
POST /mcp
Mcp-Method: server/discover

{"id": 1, "method": "server/discover",
 "params": {${META}}}`,
    says: "The client asks what the server supports. The model is not involved yet.",
  },
  {
    wire: `server → client

{"id": 1, "result": {
  "resultType": "complete",
  "supportedVersions": ["2026-07-28"],
  "capabilities": {"tools": {}},
  "instructions": "Orders can be
    cancelled until they ship.",
  "ttlMs": 3600000,
  "cacheScope": "public"}}`,
    says: "The server answers. This host copies the server's instructions into the model's context.",
  },
  {
    wire: `client → server
POST /mcp
Mcp-Method: tools/list

{"id": 2, "method": "tools/list",
 "params": {${META}}}`,
    says: "The client asks for the tools. The model still sees no tool.",
  },
  {
    wire: `server → client

{"id": 2, "result": {
  "resultType": "complete",
  "tools": [{
    "name": "cancel_order",
    "description": "Cancel an order
      that has not shipped.",
    "inputSchema": {…order_id…}}],
  "ttlMs": 300000,
  "cacheScope": "public"}}`,
    says: "The list arrives. The host turns it into a tool definition that the model can read.",
  },
  {
    wire: `(nothing is sent)

The model's call stays between the
model and the host until the host
decides to run it.`,
    says: "The model asks for a tool call. It has only written a request, and the host may ask you to approve it.",
  },
  {
    wire: `client → server
POST /mcp
Mcp-Method: tools/call
Mcp-Name: cancel_order

{"id": 3, "method": "tools/call",
 "params": {
  "name": "cancel_order",
  "arguments": {"order_id": "4711"},
  ${META}}}`,
    says: "The client sends the call. The method and tool name are repeated in HTTP headers.",
  },
  {
    wire: `server → client

{"id": 3, "result": {
  "resultType": "input_required",
  "inputRequests": {"reason": {
    "method": "elicitation/create",
    "params": {"message":
      "Why cancel order 4711?", …}}},
  "requestState": "signed…"}}`,
    says: "The server needs an answer from the person. It ends this request and the model sees nothing.",
  },
  {
    wire: `client → server   (you typed a reason)
POST /mcp
Mcp-Method: tools/call
Mcp-Name: cancel_order

{"id": 4, "method": "tools/call",
 "params": {
  "name": "cancel_order",
  "arguments": {"order_id": "4711"},
  "inputResponses": {"reason":
    {"action": "accept", "content":
      {"reason": "ordered twice"}}},
  "requestState": "signed…",
  ${META}}}`,
    says: "The client sends the same call again with a new id, your answer, and the server's state.",
  },
  {
    wire: `server → client

{"id": 4, "result": {
  "resultType": "complete",
  "content": [{"type": "text",
    "text": "Order 4711 cancelled."}],
  "isError": false}}`,
    says: "The server finishes. The host gives only the result content to the model.",
  },
  {
    wire: `(nothing is sent)

The server never receives the
conversation or the model's answer.`,
    says: "The model writes its reply from the result. The exchange is over.",
  },
];

/** What the model reads, each with the first step at which it is there. */
const CONTEXT = [
  { from: 0, who: "user", text: "Cancel order 4711." },
  {
    from: 1,
    who: "server instructions",
    text: "Orders can be cancelled until they ship.",
  },
  {
    from: 3,
    who: "tool definition",
    text: "cancel_order(order_id): Cancel an order that has not shipped.",
  },
  { from: 4, who: "model", text: 'call cancel_order {"order_id": "4711"}' },
  { from: 8, who: "tool result", text: "Order 4711 cancelled." },
  { from: 9, who: "model", text: "I cancelled order 4711." },
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .count { color: var(--text); }
  .stack { display: grid; }
  .stack > * { grid-area: 1 / 1; visibility: hidden; }
  .stack > .on { visibility: visible; }
  .readout { margin: 0 0 1rem; color: var(--text); }
  .panels { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: 0.9rem; }
  section { min-width: 0; border: 1px solid var(--border-strong); padding: 0.7rem; }
  h4 { margin: 0 0 0.6rem; font: 600 0.75rem var(--font-mono); color: var(--text); text-transform: uppercase; letter-spacing: 0.05em; }
  pre { margin: 0; font: 0.7rem/1.55 var(--font-mono); color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; }
  ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
  li { visibility: hidden; border-left: 2px solid var(--border); padding-left: 0.6rem; overflow-wrap: anywhere; }
  li.on { visibility: visible; }
  li.new { border-left-color: var(--accent); }
  li b { display: block; font-weight: 600; color: var(--text-2); }
  li span { color: var(--text); }
  li b::after { content: " · new"; visibility: hidden; color: var(--accent); }
  li.new b::after { visibility: visible; }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="back">◂ back</button>
    <button type="button" data-action="next">next ▸</button>
    <button type="button" data-action="reset">reset</button>
    <span class="count"></span>
  </div>
  <p class="readout stack" role="status">${STEPS.map(s => `<span>${s.says}</span>`).join("")}</p>
  <div class="panels">
    <section><h4>The model sees</h4><ol></ol></section>
    <section><h4>Client ↔ server</h4><div class="stack wire">${STEPS.map(() => "<pre></pre>").join("")}</div></section>
  </div>`;

class McpExchange extends HTMLElement {
  #step = 0;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    root.querySelectorAll("pre").forEach((pre, i) => {
      pre.textContent = STEPS[i]!.wire;
    });
    for (const item of CONTEXT) {
      const li = document.createElement("li");
      const who = document.createElement("b");
      const text = document.createElement("span");
      who.textContent = item.who;
      text.textContent = item.text;
      li.append(who, text);
      root.querySelector("ol")!.append(li);
    }
    root.querySelector(".controls")!.addEventListener("click", event => {
      const action = (event.target as HTMLElement).dataset["action"];
      const last = STEPS.length - 1;
      if (action === "next") this.#step = Math.min(last, this.#step + 1);
      else if (action === "back") this.#step = Math.max(0, this.#step - 1);
      else if (action === "reset") this.#step = 0;
      else return;
      this.#render();
    });
    this.#render();
  }

  #render() {
    const root = this.shadowRoot!;
    const step = this.#step;
    for (const stack of root.querySelectorAll(".stack"))
      [...stack.children].forEach((child, i) => {
        child.classList.toggle("on", i === step);
      });
    root.querySelectorAll("li").forEach((li, i) => {
      const { from } = CONTEXT[i]!;
      li.classList.toggle("on", from <= step);
      li.classList.toggle("new", from === step);
    });
    root.querySelector(".count")!.textContent =
      `step ${step + 1} of ${STEPS.length}`;
    const off = { back: step === 0, next: step === STEPS.length - 1 };
    for (const [action, disabled] of Object.entries(off))
      root
        .querySelector(`[data-action="${action}"]`)!
        .setAttribute("aria-disabled", String(disabled));
  }
}

customElements.define("gr-mcp-exchange", McpExchange);
