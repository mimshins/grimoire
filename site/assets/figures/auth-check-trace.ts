/**
 * <gr-auth-check-trace> — one API request for an order, traced through the
 * checks that decide whether it is answered. The reader picks the request and
 * where the checks run, and sees the check that stops it, the status code, and
 * who receives the order. Position in the column is the primary encoding; every
 * outcome is also text.
 *
 * Authoring contract: docs/figures.md. Controls sit in one bar at the top; the
 * column always has six rows and the readout reserves its tallest message.
 */
type Status = 200 | 401 | 403 | 404;
type Row = { where: string; state: string; kind: string };

const STAGES: { id: string; name: string; code: Status }[] = [
  { id: "present", name: "has credential", code: 401 },
  { id: "signature", name: "signature valid", code: 401 },
  { id: "expiry", name: "not expired", code: 401 },
  { id: "audience", name: "issuer, audience", code: 401 },
  { id: "role", name: "role allows it", code: 403 },
  { id: "owner", name: "owns the order", code: 404 },
];
const STATUS: Record<Status, string> = {
  200: "200 OK",
  401: "401 Unauthorized",
  403: "403 Forbidden",
  404: "404 Not Found",
};
const REQUESTS = [
  {
    label: "valid",
    caller: "alice",
    call: "GET /orders/7781",
    notes: [
      "Alice's token is genuine, current, and meant for this API, and her role may read orders. Nobody checks whose order it is; it happens to be hers.",
      "Alice's token is genuine, current, and meant for this API; her role may read orders, and the orders service confirms that order 7781 is hers.",
    ],
  },
  {
    label: "expired",
    caller: "alice",
    call: "GET /orders/7781",
    fails: "expiry",
    notes: [
      "The signature is good, but the token's expiry time has passed. The client should use its refresh token to get a new one and retry.",
    ],
  },
  {
    label: "wrong key",
    caller: "claims alice",
    call: "GET /orders/7781",
    fails: "signature",
    notes: [
      "The token says it is Alice's, but it was signed with a key the issuer does not hold. Anyone can write claims; only the issuer's key can sign them.",
    ],
  },
  {
    label: "alg none",
    caller: "claims alice",
    call: "GET /orders/7781",
    fails: "signature",
    notes: [
      "The header says alg none and there is no signature. The verifier accepts only the one algorithm it was configured with, whatever the token claims.",
    ],
  },
  {
    label: "other API",
    caller: "alice",
    call: "GET /orders/7781",
    fails: "audience",
    notes: [
      "A genuine token from the right issuer, but minted for the reports API. Its audience does not name this API, so it is refused here.",
    ],
  },
  {
    label: "no permission",
    caller: "alice",
    call: "DELETE /orders/7781",
    fails: "role",
    notes: [
      "Alice is who she says she is, but the customer role may not delete orders. The caller is known and refused: authenticated, not authorized.",
    ],
  },
  {
    label: "other's order",
    caller: "bob",
    call: "GET /orders/7781",
    fails: "owner",
    notes: [
      "Bob's token is valid and his role may read orders, so every check passes. Nobody asks whose order 7781 is, and Bob receives Alice's order: broken object level authorization.",
      "Bob passes every gateway check. The orders service loads order 7781, sees that it is Alice's, and answers 404, so Bob cannot even learn that it exists.",
    ],
  },
];

function trace(request: (typeof REQUESTS)[number], service: boolean) {
  const rows: Row[] = [];
  let stop = -1;
  STAGES.forEach((stage, i): number | void => {
    const where = i < 5 ? "gateway" : service ? "service" : "nobody";
    if (stop >= 0) return rows.push({ where, state: "not run", kind: "skip" });
    if (where === "nobody") {
      return rows.push({ where, state: "unchecked", kind: "unchecked" });
    }
    if (request.fails === stage.id) {
      stop = i;
      return rows.push({ where, state: `stop ${stage.code}`, kind: "stop" });
    }
    rows.push({ where, state: "passed", kind: "done" });
  });
  return { rows, status: stop >= 0 ? STAGES[stop].code : (200 as const) };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1.2rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  fieldset { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; margin: 0; padding: 0; border: 0; }
  legend { float: left; padding: 0; margin-right: 0.4rem; color: var(--muted); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { color: var(--surface); background: var(--text); border-color: var(--text); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 24rem) minmax(0, 1fr); gap: 1.5rem 2rem; align-items: start; }
  ol, ul { list-style: none; margin: 0; padding: 0; }
  .head, ol li { display: grid; grid-template-columns: 0.75rem minmax(0, 1fr) 4rem 5rem; gap: 0.5rem; align-items: center; height: 2.25rem; border-bottom: 1px solid var(--border); white-space: nowrap; }
  .head { height: 1.5rem; font-size: 0.6875rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  .head span:first-child { grid-column: 1 / 3; }
  .name { overflow: hidden; text-overflow: ellipsis; }
  .mark { box-sizing: border-box; width: 10px; height: 10px; border: 1px dashed var(--border-strong); }
  .done .mark { border: 0; background: var(--series-1); }
  .stop .mark { border: 3px solid var(--critical); }
  .unchecked .mark { border: 1px solid var(--attention); }
  .skip { color: var(--muted); }
  .done .name, .stop .name, .stop .state, .unchecked .state { color: var(--text); }
  .stop .state, .unchecked .state { font-weight: 600; }
  ul { display: grid; gap: 0.6rem; }
  ul li { min-height: 3em; }
  ul b { display: block; font-weight: 500; font-size: 0.6875rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  ul span { color: var(--text); }
  .leak { font-weight: 600; }
  .leak::before { content: ""; display: inline-block; width: 8px; height: 8px; margin-right: 0.4rem; background: var(--critical); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 9em; } .head, ol li { gap: 0.4rem; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <fieldset>
      <legend>request:</legend>
      ${REQUESTS.map(
        (request, i) =>
          `<button type="button" data-request="${i}" aria-pressed="false">${request.label}</button>`,
      ).join("")}
    </fieldset>
    <fieldset>
      <legend>checks run in:</legend>
      <button type="button" data-service="0" aria-pressed="false">gateway only</button>
      <button type="button" data-service="1" aria-pressed="false">gateway + service</button>
    </fieldset>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <div>
      <div class="head" aria-hidden="true"><span>check</span><span>where</span><span>outcome</span></div>
      <ol aria-label="The checks, in the order they run">
        ${'<li><i class="mark"></i><span class="name"></span><span class="where"></span><span class="state"></span></li>'.repeat(STAGES.length)}
      </ol>
    </div>
    <ul>
      <li><b>request</b><span data-part="request"></span></li>
      <li><b>status returned</b><span data-part="status"></span></li>
      <li><b>order 7781 (alice's) sent to</b><span data-part="sent"></span></li>
    </ul>
  </div>`;

class AuthCheckTrace extends HTMLElement {
  declare parts: {
    requests: HTMLButtonElement[];
    modes: HTMLButtonElement[];
    rows: HTMLLIElement[];
    readout: HTMLElement;
    request: HTMLElement;
    status: HTMLElement;
    sent: HTMLElement;
  };
  /** Index into REQUESTS of the chosen request. */
  declare request: number;
  /** Whether the orders service checks too, not only the gateway. */
  declare service: boolean;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const part = (name: string) =>
      root.querySelector<HTMLElement>(`[data-part="${name}"]`)!;
    this.parts = {
      requests: [...root.querySelectorAll<HTMLButtonElement>("[data-request]")],
      modes: [...root.querySelectorAll<HTMLButtonElement>("[data-service]")],
      rows: [...root.querySelectorAll<HTMLLIElement>("ol li")],
      readout: root.querySelector<HTMLElement>(".readout")!,
      request: part("request"),
      status: part("status"),
      sent: part("sent"),
    };
    const asked = Number(this.getAttribute("request"));
    this.request = REQUESTS[asked] ? asked : 0;
    this.service = this.getAttribute("checks") !== "gateway";
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      if (button.dataset.request) this.request = Number(button.dataset.request);
      else this.service = button.dataset.service === "1";
      this.render();
    });
  }

  render() {
    const request = REQUESTS[this.request] ?? REQUESTS[0];
    const { rows, status } = trace(request, this.service);
    const { requests, modes, readout } = this.parts;

    requests.forEach((button, i) =>
      button.setAttribute("aria-pressed", String(i === this.request)),
    );
    modes.forEach(button =>
      button.setAttribute(
        "aria-pressed",
        String((button.dataset.service === "1") === this.service),
      ),
    );
    this.parts.rows.forEach((row, i) => {
      const [, name, where, state] = row.children;
      row.className = rows[i].kind;
      name!.textContent = STAGES[i].name;
      where!.textContent = rows[i].where;
      state!.textContent = rows[i].state;
    });

    const note = request.notes[this.service ? request.notes.length - 1 : 0];
    readout.textContent = `${note} Result: ${STATUS[status]}.`;
    this.parts.request.textContent = `${request.caller} · ${request.call}`;
    this.parts.status.textContent = STATUS[status];
    const leaked = status === 200 && request.caller !== "alice";
    const sent = this.parts.sent;
    sent.className = leaked ? "leak" : "";
    sent.textContent =
      status !== 200
        ? "nobody"
        : leaked
          ? "bob, who does not own it: a leak"
          : "alice, its owner";
  }
}

customElements.define("gr-auth-check-trace", AuthCheckTrace);
