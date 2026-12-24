/**
 * <gr-gateway-chain> — one request walking an API gateway's chain of stages.
 * The reader picks the request and where the rate limiter sits, and sees how
 * far the request travels, the stage that stops it, the status code returned,
 * and the work done before the answer. Position in the column is the primary
 * encoding; every outcome is also text. The work units are a stated model, the
 * same table as `scripts/experiments/api-gateway.ts`.
 *
 * Authoring contract: docs/figures.md. Controls sit in one bar at the top; the
 * column always has six rows and the readout reserves its tallest message.
 */
const COST = { tls: 1, route: 1, auth: 5, limit: 2, validate: 3, upstream: 20 };
const TIMED_OUT = 60;
const MOST = 72;
const NAMES = {
  tls: "terminate TLS",
  route: "match route",
  auth: "authenticate",
  limit: "rate limit",
  validate: "validate body",
  upstream: "call upstream",
};
const STATUS = {
  200: "200 OK",
  400: "400 Bad Request",
  401: "401 Unauthorized",
  404: "404 Not Found",
  429: "429 Too Many Requests",
  504: "504 Gateway Timeout",
};
const REQUESTS = [
  {
    label: "valid",
    notes: ["A valid request passes every check and the service answers."],
  },
  {
    label: "no credential",
    credential: false,
    notes: [
      "No credential, so authentication refuses the request. The limiter sits behind it and never counts this sender.",
      "No credential. This address is under its limit, so the limiter lets the request by and authentication refuses it one stage later.",
    ],
  },
  {
    label: "flood, no credential",
    credential: false,
    addressOver: true,
    notes: [
      "One of a flood from a single address, with no credential. Authentication refuses each one and pays for a check each time, because the limiter behind it never sees them.",
      "One of a flood from a single address. The limiter counts by address, finds this one over its limit, and refuses before authentication does any work.",
    ],
  },
  {
    label: "over quota",
    callerOver: true,
    notes: [
      "The credential is valid, so the limiter knows the caller, finds it over its quota, and refuses. The service is spared.",
      "The limiter runs before the caller is known and can only count addresses. This address is under its limit, so the caller's quota is never checked and the service does the work.",
    ],
  },
  {
    label: "unknown route",
    route: false,
    notes: [
      "No route matches this path, so the gateway answers at once. Policies hang on routes; with no route there is nothing else to run.",
    ],
  },
  {
    label: "malformed body",
    body: false,
    notes: [
      "The body does not fit the route's schema. The gateway refuses it, and the service never has to parse it.",
    ],
  },
  {
    label: "slow upstream",
    slow: true,
    notes: [
      "Every check passes, then the service does not answer in time. The gateway held a connection for the whole timeout before giving up: the most expensive way to fail.",
    ],
  },
];

type Stage = keyof typeof COST;
type Request = (typeof REQUESTS)[number];

function travel(request: Request, first: boolean) {
  const chain: Stage[] = first
    ? ["tls", "route", "limit", "auth", "validate", "upstream"]
    : ["tls", "route", "auth", "limit", "validate", "upstream"];
  const refuse: Partial<Record<Stage, number | false>> = {
    route: request.route === false && 404,
    auth: request.credential === false && 401,
    limit: (first ? request.addressOver : request.callerOver) && 429,
    validate: request.body === false && 400,
    upstream: request.slow && 504,
  };
  const spent = [];
  for (const stage of chain) {
    spent.push(stage === "upstream" && request.slow ? TIMED_OUT : COST[stage]);
    if (refuse[stage]) break;
  }
  const stop = spent.length - 1;
  return {
    chain,
    spent,
    stop,
    status: (refuse[chain[stop]] || 200) as keyof typeof STATUS,
    work: spent.reduce((sum, units) => sum + units, 0),
  };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 0.9rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  fieldset { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; margin: 0; padding: 0; border: 0; }
  legend { float: left; padding: 0; margin-right: 0.4rem; color: var(--muted); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { color: var(--surface); background: var(--text); border-color: var(--text); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { margin: 0; accent-color: var(--accent); }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 22rem) minmax(0, 1fr); gap: 1.5rem 2rem; align-items: start; }
  ol, ul { list-style: none; margin: 0; padding: 0; }
  .head, ol li { display: grid; grid-template-columns: 0.75rem minmax(0, 1fr) 6rem 2.25rem; gap: 0.5rem; align-items: center; height: 2.25rem; border-bottom: 1px solid var(--border); white-space: nowrap; }
  .head { height: 1.5rem; font-size: 0.6875rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  .head span:first-child { grid-column: 1 / 3; }
  .mark { box-sizing: border-box; width: 10px; height: 10px; border: 1px dashed var(--border-strong); }
  .done .mark { border: 0; background: var(--series-1); }
  .stop .mark { border: 3px solid var(--critical); }
  .skip { color: var(--muted); }
  .done .name, .stop .name, .stop .state { color: var(--text); }
  .stop .state { font-weight: 600; }
  .work, .head span:last-child { text-align: right; font-variant-numeric: tabular-nums; }
  ul { display: grid; gap: 0.6rem; }
  ul li { min-height: 3em; }
  ul b { display: block; font-weight: 500; font-size: 0.6875rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  ul span { color: var(--text); }
  .meter { display: block; height: 8px; margin-top: 0.3rem; background: var(--chart-cell); }
  .fill { display: block; height: 100%; background: var(--series-1); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 9em; } }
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
    <label><input type="checkbox"> rate limit before authentication</label>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <div>
      <div class="head" aria-hidden="true"><span>stage</span><span>outcome</span><span>work</span></div>
      <ol aria-label="The gateway's stages, in the order they run">
        ${'<li><i class="mark"></i><span class="name"></span><span class="state"></span><span class="work"></span></li>'.repeat(6)}
      </ol>
    </div>
    <ul>
      <li><b>status returned</b><span data-part="status"></span></li>
      <li><b>work before the answer</b><span data-part="work"></span><span class="meter"><span class="fill"></span></span></li>
      <li><b>service reached</b><span data-part="service"></span></li>
      <li><b>the limiter counts by</b><span data-part="limiter"></span></li>
    </ul>
  </div>`;

class GatewayChain extends HTMLElement {
  declare parts: {
    buttons: HTMLButtonElement[];
    rows: Element[];
    readout: HTMLElement;
    fill: HTMLElement;
    status: HTMLElement;
    work: HTMLElement;
    service: HTMLElement;
    limiter: HTMLElement;
  };
  /** Index into REQUESTS. */
  declare request: number;
  /** True when the rate limiter runs before authentication. */
  declare first: boolean;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const part = (name: string) =>
      root.querySelector<HTMLElement>(`[data-part="${name}"]`)!;
    this.parts = {
      buttons: [...root.querySelectorAll("button")],
      rows: [...root.querySelectorAll("ol li")],
      readout: root.querySelector<HTMLElement>(".readout")!,
      fill: root.querySelector<HTMLElement>(".fill")!,
      status: part("status"),
      work: part("work"),
      service: part("service"),
      limiter: part("limiter"),
    };
    this.request = 0;
    this.first = false;
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      this.request = Number(button.dataset.request);
      this.render();
    });
    root.addEventListener("change", event => {
      this.first = (event.target as HTMLInputElement).checked;
      this.render();
    });
  }

  render() {
    const request = REQUESTS[this.request];
    const { chain, spent, stop, status, work } = travel(request, this.first);
    const answered = status === 200;
    const parts = this.parts;
    const { buttons, rows, readout, fill } = parts;

    buttons.forEach((button, i) =>
      button.setAttribute("aria-pressed", String(i === this.request)),
    );
    rows.forEach((row, i) => {
      const stage = chain[i];
      const by = this.first ? "address" : "caller";
      const [, name, state, units] = row.children;
      row.className =
        i > stop ? "skip" : i < stop || answered ? "done" : "stop";
      name.textContent =
        stage === "limit" ? `${NAMES[stage]}: ${by}` : NAMES[stage];
      state.textContent =
        i > stop
          ? "not reached"
          : i < stop
            ? "passed"
            : answered
              ? "answered 200"
              : `${status === 504 ? "timeout" : "stopped"} ${status}`;
      units.textContent = i > stop ? "·" : String(spent[i]);
    });

    const reached = stop === chain.length - 1;
    readout.textContent = `${request.notes[this.first ? request.notes.length - 1 : 0]} ${STATUS[status]} after ${work} units of work.`;
    parts.status.textContent = STATUS[status];
    parts.work.textContent = `${work} of ${MOST} units`;
    fill.style.width = `${(work / MOST) * 100}%`;
    parts.service.textContent = !reached
      ? "no"
      : answered
        ? "yes"
        : "yes, held until the timeout";
    parts.limiter.textContent = this.first
      ? "address (the caller is not known yet)"
      : "caller (it runs after authentication)";
  }
}

customElements.define("gr-gateway-chain", GatewayChain);
