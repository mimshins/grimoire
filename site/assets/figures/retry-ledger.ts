/**
 * <gr-retry-ledger> — one checkout, sent as `POST /orders` up to four times.
 * The reader decides what the network does to each attempt (delivered, request
 * lost, response lost) and whether the client sends an idempotency key, and
 * sees how many orders the server ends up holding. Arrows that stop halfway
 * are lost messages; a square beside the server is an order it created. The
 * readout and the list state every outcome in text.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; the drawing always has four attempt bands and the
 * readout reserves its tallest message, so the figure never shifts.
 */
const MAX = 4;
const CLIENT = 44;
const SERVER = 226;
const MIDDLE = 135;
const TOP = 24;
const BAND = 52;
type Fate = "response" | "request" | "ok";
type Attempt = { fate: Fate; order: number; created: boolean };

const FATES: Record<Fate, string> = {
  response: "response lost",
  request: "request lost",
  ok: "delivered",
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  fieldset { display: flex; flex-wrap: wrap; gap: 0.3rem 0.8rem; margin: 0; padding: 0; border: 0; }
  legend { float: left; padding: 0; margin-right: 0.8rem; color: var(--muted); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { margin: 0; accent-color: var(--accent); }
  .readout { margin: 0 0 1rem; min-height: 6em; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 22rem) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
  svg { display: block; width: 100%; height: auto; shape-rendering: crispEdges; }
  text { font: 9px var(--font-mono); fill: var(--text-2); }
  .head-label { fill: var(--muted); text-anchor: middle; letter-spacing: 0.06em; text-transform: uppercase; }
  .n { fill: var(--muted); }
  .n--used { fill: var(--text); font-weight: 600; }
  .life { stroke: var(--border-strong); stroke-width: 1; }
  .wire { fill: none; stroke: var(--text-2); stroke-width: 1.5; }
  .wire--lost { stroke-dasharray: 4 3; }
  .tip { fill: var(--text-2); }
  .cross { fill: none; stroke: var(--critical); stroke-width: 2; }
  .lost { fill: var(--text); font-weight: 600; }
  .order { fill: var(--series-1); }
  .order--extra { fill: none; stroke: var(--critical); stroke-width: 2; stroke-dasharray: 3 2; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
  li { min-height: 3em; }
  li b { display: block; font-weight: 500; font-size: 0.6875rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  li span { color: var(--text); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 12em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="send">send request</button>
    <fieldset>
      <legend>next attempt:</legend>
      ${Object.entries(FATES)
        .map(
          ([value, text], i) =>
            `<label><input type="radio" name="fate" value="${value}"${i === 0 ? " checked" : ""}> ${text}</label>`,
        )
        .join("")}
    </fieldset>
    <label><input type="checkbox"> idempotency key</label>
    <button type="button" data-action="reset">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <svg viewBox="0 0 310 236" role="img"></svg>
    <ul>
      <li><b>orders on the server</b><span data-part="orders"></span></li>
      <li><b>key stored by the server</b><span data-part="stored"></span></li>
      <li><b>what the client knows</b><span data-part="client"></span></li>
    </ul>
  </div>`;

function arrow(from: number, to: number, y: number, lost: boolean) {
  const direction = Math.sign(to - from);
  const end = lost ? MIDDLE : to;
  const tip = lost
    ? `<path class="cross" d="M${end - 4} ${y - 4}l8 8m0 -8l-8 8"/><text class="lost" x="${end + 10 * direction}" y="${y + 3}" text-anchor="${direction > 0 ? "start" : "end"}">lost</text>`
    : `<path class="tip" d="M${end} ${y}l${-7 * direction} -4v8z"/>`;
  return `<path class="wire${lost ? " wire--lost" : ""}" d="M${from} ${y}H${end - 6 * direction}"/>${tip}`;
}

class RetryLedger extends HTMLElement {
  declare parts: {
    send: HTMLButtonElement;
    svg: SVGSVGElement;
    readout: HTMLElement;
    orders: HTMLElement;
    stored: HTMLElement;
    client: HTMLElement;
  };
  /** What happens to the next attempt. */
  declare fate: Fate;
  declare withKey: boolean;
  declare attempts: Attempt[];
  /** Orders created on the server. */
  declare orders: number;
  /** Whether the client got a response. */
  declare answered: boolean;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      send: root.querySelector<HTMLButtonElement>('[data-action="send"]')!,
      svg: root.querySelector("svg")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      orders: root.querySelector<HTMLElement>('[data-part="orders"]')!,
      stored: root.querySelector<HTMLElement>('[data-part="stored"]')!,
      client: root.querySelector<HTMLElement>('[data-part="client"]')!,
    };
    this.fate = "response";
    this.withKey = false;
    this.clear(
      "One checkout, one order wanted. Send the request; its response will be lost. Then send it again.",
    );

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      if (button.dataset.action === "send") this.send();
      else this.clear("Cleared. The same checkout is ready to be sent again.");
    });
    root.addEventListener("change", event => {
      if ((event.target as HTMLInputElement).type === "radio") {
        this.fate = (event.target as HTMLInputElement).value as Fate;
        this.message = `The next attempt: ${FATES[this.fate]}.`;
        this.render();
        return;
      }
      this.withKey = (event.target as HTMLInputElement).checked;
      this.clear(
        this.withKey
          ? "Key on: every attempt for this checkout now carries the same key, k1. The run starts over."
          : "Key off: the attempts carry nothing that ties them together. The run starts over.",
      );
    });
  }

  clear(message: string) {
    this.attempts = [];
    this.orders = 0;
    this.answered = false;
    this.message = message;
    this.render();
  }

  send() {
    const fate = this.fate;
    const number = this.attempts.length + 1;
    const stored = this.withKey && this.orders > 0;
    let message = `Attempt ${number} never reached the server. The client sees only a timeout.`;
    let order = 0;
    if (fate !== "request") {
      order = stored ? 1 : ++this.orders;
      const did = stored
        ? "carried key k1 again: the server found it, created nothing, and replayed the stored answer"
        : order > 1
          ? `looked like a new checkout to the server, which created order ${order}`
          : `reached the server, which created order ${order}`;
      message =
        fate === "ok"
          ? `Attempt ${number} ${did}. The client has its answer: order ${order}.`
          : `Attempt ${number} ${did}. The response was lost, so the client sees only a timeout.`;
    }
    this.attempts.push({ fate, order, created: order > 0 && !stored });
    this.answered = fate === "ok";
    if (this.answered || number === MAX) {
      const extra = this.orders - 1;
      const outcome =
        extra > 0
          ? `${this.orders} orders exist for one checkout — ${extra} too many.`
          : this.orders === 1
            ? "Exactly one order exists."
            : "No order exists.";
      message += this.answered
        ? ` ${outcome}`
        : ` The client gives up without learning the result. ${outcome}`;
    }
    this.message = message;
    this.render();
  }

  render() {
    const key = this.withKey ? " · key k1" : "";
    const bands = Array.from({ length: MAX }, (_, i) => {
      const y = TOP + i * BAND;
      const attempt = this.attempts[i];
      const label = `<text class="n${attempt ? " n--used" : ""}" x="4" y="${y + 21}">#${i + 1}</text>`;
      if (!attempt) return label;
      const { fate, order, created } = attempt;
      let out = `${label}<text x="${CLIENT + 8}" y="${y + 9}">POST /orders${key}</text>${arrow(CLIENT + 2, SERVER - 2, y + 18, fate === "request")}`;
      if (fate === "request") return out;
      out += `<text x="${SERVER - 8}" y="${y + 32}" text-anchor="end">201 · order ${order}${created ? "" : " (replay)"}</text>${arrow(SERVER - 2, CLIENT + 2, y + 42, fate === "response")}`;
      out += created
        ? `<rect class="order${order > 1 ? " order--extra" : ""}" x="${SERVER + 14}" y="${y + 11}" width="13" height="13"/><text x="${SERVER + 33}" y="${y + 21}">order ${order}</text>`
        : `<text x="${SERVER + 14}" y="${y + 21}">key found</text>`;
      return out;
    }).join("");

    const { send, svg, readout, orders, stored, client } = this.parts;
    const sent = this.attempts.length;
    svg.setAttribute(
      "aria-label",
      `${sent} of ${MAX} attempts sent; orders on the server: ${this.orders}.`,
    );
    svg.innerHTML = `<text class="head-label" x="${CLIENT}" y="10">client</text><text class="head-label" x="${SERVER}" y="10">server</text><path class="life" d="M${CLIENT} 18V232M${SERVER} 18V232"/>${bands}`;
    readout.textContent = this.message;
    orders.textContent =
      this.orders > 1
        ? `${this.orders} — one intended, ${this.orders - 1} duplicated`
        : `${this.orders}`;
    stored.textContent = !this.withKey
      ? "none — the client sends no key"
      : this.orders > 0
        ? "k1 → 201, order 1"
        : "none yet";
    client.textContent = this.answered
      ? `order ${this.attempts.at(-1)!.order} was created`
      : sent === MAX
        ? "nothing — it gave up"
        : sent > 0
          ? "nothing — every attempt timed out"
          : "nothing yet";
    send.setAttribute("aria-disabled", String(this.answered || sent >= MAX));
  }
}

customElements.define("gr-retry-ledger", RetryLedger);
