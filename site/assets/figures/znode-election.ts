/**
 * <gr-znode-election> — ZooKeeper's leader-election recipe. Up to five clients
 * each hold an ephemeral sequential znode under /election, and the lowest
 * sequence number leads. The reader adds a client, crashes one, and switches
 * between two ways of watching, and sees who is woken and how many requests
 * follow. Meaning is in text and shape first: the leader's mark is filled, a
 * woken client's row is outlined, and an arrow runs from each waiting client to
 * the znode it watches.
 *
 * The model is deterministic and instant: a crash expires the session at once
 * (a real ensemble waits out the session timeout), no message is lost, and
 * nothing changes between a client's getChildren and its exists call.
 * Attribute: `clients` (initial count, 1–5). Authoring contract:
 * docs/figures.md. The controls sit in one bar at the top and every changing
 * part has a reserved size.
 */
type Recipe = "lowest" | "pred";
/** Clients notified, then requests they sent. */
type Cost = [number, number];

const NAMES = ["A", "B", "C", "D", "E"];
const TOP = 34;
const ROW = 30;
const RECIPES = { lowest: "the lowest znode", pred: "their predecessor" };

const znode = (seq: number) => `n_${String(seq).padStart(10, "0")}`;
const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .crash { display: inline-flex; gap: 0.3rem; align-items: center; color: var(--muted); }
  .crash button { padding-inline: 0.55rem; }
  fieldset { display: flex; flex-wrap: wrap; gap: 0.3rem 0.8rem; margin: 0; padding: 0; border: 0; }
  legend { float: left; padding: 0; margin-right: 0.8rem; color: var(--muted); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { margin: 0; accent-color: var(--accent); }
  .stage { display: grid; grid-template-columns: minmax(0, 21rem) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
  svg { display: block; width: 100%; height: auto; shape-rendering: crispEdges; }
  text { font: 10px var(--font-mono); fill: var(--text-2); dominant-baseline: central; }
  .path, .off { fill: var(--muted); }
  .strong { fill: var(--text); font-weight: 600; }
  .mark { fill: none; stroke: var(--text-2); stroke-width: 1.5; }
  .mark--lead { fill: var(--series-1); stroke: var(--series-1); }
  .mark--off { stroke: var(--border-strong); stroke-dasharray: 2 2; }
  .woken { fill: none; stroke: var(--text); stroke-width: 1.5; }
  .watch { fill: none; stroke: var(--text-2); stroke-width: 1; }
  .head { fill: var(--text-2); }
  .readout { margin: 0 0 1rem; min-height: 9em; color: var(--text); }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  caption { text-align: left; color: var(--muted); padding-bottom: 0.3rem; }
  th, td { padding: 0.25rem 0.5rem 0.25rem 0; text-align: left; font-weight: 400; border-top: 1px solid var(--border); }
  td, .num { text-align: right; width: 4.5em; }
  tr.used th, tr.used td { color: var(--text); font-weight: 600; }
  @media (max-width: 40rem) { .stage { grid-template-columns: minmax(0, 1fr); } svg { max-width: 21rem; } .readout { min-height: 7.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-add>+ add client</button>
    <span class="crash" role="group" aria-label="Crash a client">crash:${NAMES.map((name, i) => `<button type="button" data-crash="${i}" aria-label="Crash client ${name}">${name}</button>`).join("")}</span>
    <fieldset>
      <legend>waiting clients watch:</legend>
      ${Object.entries(RECIPES)
        .map(
          ([value, text]) =>
            `<label><input type="radio" name="watch" value="${value}"> ${text}</label>`,
        )
        .join("")}
    </fieldset>
  </div>
  <div class="stage">
    <svg viewBox="6 0 284 172" role="img"></svg>
    <div>
      <p class="readout" role="status"></p>
      <table>
        <caption>After the last crash</caption>
        <tr><th scope="col">clients watch</th><th scope="col" class="num">notified</th><th scope="col" class="num">requests</th></tr>
        ${Object.entries(RECIPES)
          .map(
            ([value, text]) =>
              `<tr data-recipe="${value}"><th scope="row">${text}</th><td></td><td></td></tr>`,
          )
          .join("")}
      </table>
    </div>
  </div>`;

class ZnodeElection extends HTMLElement {
  declare parts: {
    add: HTMLButtonElement;
    crash: HTMLButtonElement[];
    radios: HTMLInputElement[];
    svg: SVGSVGElement;
    readout: HTMLElement;
    rows: HTMLTableRowElement[];
  };
  /** Sequence number of each client's znode; null without a session. */
  declare seqs: (number | null)[];
  declare next: number;
  declare recipe: Recipe;
  /** Clients the last crash notified. */
  declare woken: Set<number>;
  /** Cost of the last crash under each recipe. */
  declare last: Record<Recipe, Cost> | null;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      add: root.querySelector<HTMLButtonElement>("[data-add]")!,
      crash: [...root.querySelectorAll<HTMLButtonElement>("[data-crash]")],
      radios: [...root.querySelectorAll("input")],
      svg: root.querySelector("svg")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      rows: [...root.querySelectorAll<HTMLTableRowElement>("[data-recipe]")],
    };

    const initial = Math.round(Number(this.getAttribute("clients"))) || 4;
    const count = Math.max(1, Math.min(NAMES.length, initial));
    this.seqs = NAMES.map((_, i) => (i < count ? i : null));
    this.next = count;
    this.recipe = "lowest";
    this.woken = new Set();
    this.last = null;
    this.message =
      "Every client created an ephemeral sequential znode under /election. A holds the lowest number, so A leads.";
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      if (button.dataset.crash) this.crash(Number(button.dataset.crash));
      else this.add();
    });
    root.addEventListener("change", event => {
      this.recipe = (event.target as HTMLInputElement).value as Recipe;
      this.woken = new Set();
      this.message =
        this.recipe === "lowest"
          ? "Every waiting client now watches the lowest znode, the leader's."
          : "Every waiting client now watches only the znode just below its own.";
      this.render();
    });
  }

  order() {
    return this.seqs
      .flatMap((seq, i) => (seq === null ? [] : [i]))
      .toSorted((a, b) => this.seqs[a]! - this.seqs[b]!);
  }

  target(client: number, order: number[]) {
    const at = order.indexOf(client);
    if (at <= 0) return null;
    return order[this.recipe === "lowest" ? 0 : at - 1];
  }

  add() {
    const client = this.seqs.indexOf(null);
    if (client < 0) return;
    this.seqs[client] = this.next++;
    this.woken = new Set();
    const name = NAMES[client];
    const watched = this.target(client, this.order());
    this.message =
      `Client ${name} opened a session and created ${znode(this.seqs[client]!)}. ` +
      (watched === null
        ? `It is the lowest znode, so ${name} leads.`
        : `It is not the lowest, so ${name} waits and watches ${NAMES[watched]}'s znode.`);
    this.render();
  }

  crash(client: number) {
    const before = this.order();
    const at = before.indexOf(client);
    const after = before.filter(other => other !== client);
    const led = at === 0;
    const next = before[at + 1];
    this.last = {
      lowest: led ? [after.length, Math.max(0, 2 * after.length - 1)] : [0, 0],
      pred: next === undefined ? [0, 0] : [1, led ? 1 : 2],
    };
    const herd = led ? after : [];
    const one = next === undefined ? [] : [next];
    this.woken = new Set(this.recipe === "lowest" ? herd : one);
    const [notified, requests] = this.last[this.recipe];
    const woke = notified
      ? `${plural(notified, "client")} ${notified === 1 ? "was" : "were"} notified and sent ${plural(requests, "request")}`
      : "No client was watching it, so nobody was notified";
    const leader = after.length
      ? `${NAMES[after[0]]} ${led ? "holds the lowest number now and leads" : "still leads"}`
      : "No znode is left, so nobody leads";
    this.message = `Client ${NAMES[client]} crashed. Its session expired and ZooKeeper deleted ${znode(this.seqs[client]!)}. ${woke}. ${leader}.`;
    this.seqs[client] = null;
    this.render();
  }

  render() {
    const order = this.order();
    const waiting = order.slice(1);
    const y = (client: number) => TOP + client * ROW;
    const arrows = waiting
      .map((client, lane) => {
        const x = 46 - lane * 11;
        const to = y(this.target(client, order)!) + 4;
        return `<path class="watch" d="M56 ${y(client) - 4}H${x}V${to}H52"/><path class="head" d="M52 ${to - 3}L56 ${to}L52 ${to + 3}Z"/>`;
      })
      .join("");
    const rows = NAMES.map((name, client) => {
      const seq = this.seqs[client];
      const mid = y(client);
      const watched = this.target(client, order);
      const kind = seq === null ? "off" : watched === null ? "lead" : "wait";
      const role =
        kind === "lead"
          ? `<text class="strong" x="178" y="${mid}">leads</text>`
          : kind === "wait"
            ? `<text x="178" y="${mid}">watches ${NAMES[watched!]}</text>`
            : "";
      const woken = this.woken.has(client)
        ? `<rect class="woken" x="59" y="${mid - 12}" width="230" height="24"/><text class="strong" x="250" y="${mid}">woken</text>`
        : "";
      return `${woken}<rect class="mark mark--${kind}" x="63" y="${mid - 5}" width="10" height="10"/><text class="strong" x="81" y="${mid}">${name}</text><text class="${kind === "off" ? "off" : ""}" x="96" y="${mid}">${seq === null ? "no session" : znode(seq)}</text>${role}`;
    }).join("");

    const { add, crash, radios, svg, readout, rows: table } = this.parts;
    const leader = order.length ? `${NAMES[order[0]]} leads` : "nobody leads";
    svg.setAttribute(
      "aria-label",
      `${plural(order.length, "client")} under /election; ${leader}.`,
    );
    svg.innerHTML = `<text class="path" x="62" y="10">/election</text>${arrows}${rows}`;
    readout.textContent = this.message;
    add.setAttribute("aria-disabled", String(order.length >= NAMES.length));
    crash.forEach((button, client) =>
      button.setAttribute("aria-disabled", String(this.seqs[client] === null)),
    );
    for (const radio of radios) radio.checked = radio.value === this.recipe;
    for (const row of table) {
      const [notified, requests] = this.last?.[
        row.dataset.recipe as Recipe
      ] ?? ["—", "—"];
      row.classList.toggle("used", row.dataset.recipe === this.recipe);
      row.cells[1].textContent = String(notified);
      row.cells[2].textContent = String(requests);
    }
  }
}

customElements.define("gr-znode-election", ZnodeElection);
