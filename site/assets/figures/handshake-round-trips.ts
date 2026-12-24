/**
 * <gr-handshake-round-trips> — a ladder diagram of what a client waits for
 * before the first byte of an HTTP response. Pick the protocol stack, the state
 * of the connection, and the round-trip time; the ladder shows every message
 * and the readout states the count. Time runs downward on a fixed scale of
 * four round trips, so a shorter setup visibly ends higher. Position and the
 * typed labels carry the meaning; color only groups the messages by phase.
 *
 * Attributes: `stack` (`tls12`, `tls13`, `quic`), `connection` (`new`,
 * `resumed`, `open`), `early` (`on` to start with 0-RTT early data), `rtt`
 * (milliseconds per round trip, 10–300).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, and every part that changes with state has a reserved
 * size, so the figure never shifts.
 */
type Stack = keyof typeof STACKS;
type State = keyof typeof STATES;
type Phase = keyof typeof PHASES;
type Trip = ReturnType<typeof trip>;

const STACKS = { tls12: "TCP + TLS 1.2", tls13: "TCP + TLS 1.3", quic: "QUIC" };
const STATES = {
  new: "a new connection",
  resumed: "a resumed connection",
  open: "a connection that is already open",
};
const PHASES = {
  tcp: { label: "TCP", color: "var(--series-1)" },
  tls: { label: "TLS", color: "var(--series-2)" },
  quic: { label: "QUIC", color: "var(--series-3)" },
  http: { label: "HTTP", color: "var(--series-4)" },
};
const LEFT = 52;
const RIGHT = 264;
const TOP = 30;
const STEP = 60;
const MAX_TRIPS = 4;
const SLOPE = (Math.atan2(STEP / 2, RIGHT - LEFT) * 180) / Math.PI;

const trip = (phase: Phase, out: string, back: string) => ({
  phase,
  out,
  back,
});
const plural = (count: number) =>
  `${count} round trip${count === 1 ? "" : "s"}`;
const fixed = (value: number) => Number(value.toFixed(1));

const TCP = trip("tcp", "SYN", "SYN-ACK");
const REQUEST = trip("http", "HTTP request", "HTTP response");
const FINISHED = trip("http", "Finished + HTTP request", "HTTP response");
const riding = (out: string) => trip("http", out, "Finished + HTTP response");

function roundTrips(stack: Stack, state: State, early: boolean) {
  if (state === "open") return [REQUEST];
  const resumed = state === "resumed";
  const rides = early && resumed && stack !== "tls12";
  const hello = `ServerHello, ${resumed ? "" : "Cert, "}Finished`;
  if (stack === "quic") {
    if (rides) return [riding("ClientHello + 0-RTT request")];
    return [trip("quic", "Initial: ClientHello", hello), FINISHED];
  }
  if (stack === "tls13") {
    if (rides) return [TCP, riding("ClientHello + early request")];
    return [TCP, trip("tls", "ClientHello + key share", hello), FINISHED];
  }
  if (resumed) {
    return [TCP, trip("tls", "ClientHello + session ID", hello), FINISHED];
  }
  const keys = trip("tls", "Key exchange, Finished", "Finished");
  const hellos = trip("tls", "ClientHello", "ServerHello, Certificate");
  return [TCP, hellos, keys, REQUEST];
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1.25rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .group { display: inline-flex; flex-wrap: wrap; gap: 0.35rem 0.75rem; align-items: center; }
  .caption { color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; color: var(--text); }
  label:has([aria-disabled="true"]) { opacity: 0.45; cursor: not-allowed; }
  input { accent-color: var(--accent); margin: 0; }
  input[type="range"] { width: 7rem; }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { display: inline-block; min-width: 6ch; font-variant-numeric: tabular-nums; }
  .stage { display: grid; grid-template-columns: minmax(0, 21rem) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
  svg { display: block; width: 100%; height: auto; overflow: visible; }
  .lane, .grid, .done { shape-rendering: crispEdges; }
  .lane { stroke: var(--border-strong); stroke-width: 1; }
  .grid { stroke: var(--chart-grid); stroke-width: 1; stroke-dasharray: 2 3; }
  .done { stroke: var(--text); stroke-width: 1.5; }
  .wire { fill: none; stroke-width: 1.5; }
  .head-label, .tick, .phase, .msg, .mark { font-family: var(--font-mono); }
  .head-label { fill: var(--text); font-size: 10px; font-weight: 600; text-anchor: middle; }
  .tick { fill: var(--muted); font-size: 9px; }
  .phase { fill: var(--text); font-size: 10px; font-weight: 600; text-anchor: end; dominant-baseline: central; }
  .msg { fill: var(--text); font-size: 9.5px; text-anchor: middle; }
  .mark { fill: var(--text); font-size: 9.5px; font-weight: 600; }
  .byte { fill: var(--text); }
  .readout { margin: 0 0 0.9rem; min-height: 12em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.25rem; font-variant-numeric: tabular-nums; }
  li { display: grid; grid-template-columns: 8px minmax(0, 1fr); gap: 0.5rem; align-items: baseline; min-height: 3em; }
  .swatch { width: 8px; height: 8px; background: var(--c); }
  li.off { color: var(--muted); }
  li.off .swatch { background: none; box-shadow: inset 0 0 0 1px var(--border-strong); }
  li.total { color: var(--text); font-weight: 600; border-top: 1px solid var(--border); padding-top: 0.4rem; }
  @media (max-width: 38rem) { .stage { grid-template-columns: minmax(0, 1fr); } svg { max-width: 21rem; margin-inline: auto; } }
  @media print { .controls { display: none; } }
`);

const radios = (name: string, options: Record<string, string>) =>
  Object.entries(options)
    .map(
      ([value, text]) =>
        `<label><input type="radio" name="${name}" value="${value}">${text}</label>`,
    )
    .join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <span class="group" role="radiogroup" aria-label="Protocol stack"><span class="caption">stack</span>${radios("stack", STACKS)}</span>
    <span class="group" role="radiogroup" aria-label="Connection state"><span class="caption">connection</span>${radios("state", { new: "new", resumed: "resumed", open: "already open" })}</span>
    <label><input type="checkbox" name="early">0-RTT early data</label>
    <label>round trip<input type="range" name="rtt" min="10" max="300" step="10"><output></output></label>
  </div>
  <div class="stage">
    <svg viewBox="0 0 320 292" role="img"></svg>
    <div>
      <p class="readout" role="status"></p>
      <ul aria-label="Round trips by phase">
        <li data-row="tcp"><span class="swatch"></span><span></span></li>
        <li data-row="tls"><span class="swatch"></span><span></span></li>
        <li data-row="http"><span class="swatch"></span><span></span></li>
        <li class="total" data-row="total"><span></span><span></span></li>
      </ul>
    </div>
  </div>`;

class HandshakeRoundTrips extends HTMLElement {
  declare stack: Stack;
  declare state: State;
  /** Whether 0-RTT early data is asked for. */
  declare early: boolean;
  /** Milliseconds per round trip. */
  declare rtt: number;
  declare parts: {
    early: HTMLInputElement;
    range: HTMLInputElement;
    output: HTMLOutputElement;
    svg: SVGSVGElement;
    readout: HTMLElement;
    rows: Record<string, HTMLLIElement>;
  };

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const pick = <K extends string>(
      value: string | null,
      allowed: Record<K, unknown>,
      fallback: K,
    ) => (Object.hasOwn(allowed, value!) ? (value as K) : fallback);
    this.stack = pick(this.getAttribute("stack"), STACKS, "tls12");
    this.state = pick(this.getAttribute("connection"), STATES, "new");
    this.early = this.getAttribute("early") === "on";
    const rtt = Math.round(Number(this.getAttribute("rtt") ?? 100) / 10) * 10;
    this.rtt = Math.max(10, Math.min(300, rtt || 100));
    this.parts = {
      early: root.querySelector<HTMLInputElement>('[name="early"]')!,
      range: root.querySelector<HTMLInputElement>('[name="rtt"]')!,
      output: root.querySelector("output")!,
      svg: root.querySelector("svg")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      rows: Object.fromEntries(
        [...root.querySelectorAll("li")].map(
          row => [row.dataset.row!, row] as const,
        ),
      ),
    };
    root.querySelector<HTMLInputElement>(
      `[name="stack"][value="${this.stack}"]`,
    )!.checked = true;
    root.querySelector<HTMLInputElement>(
      `[name="state"][value="${this.state}"]`,
    )!.checked = true;
    this.parts.early.checked = this.early;
    this.parts.range.value = String(this.rtt);
    this.render("");

    root.addEventListener("click", event => {
      if (
        (event.target as Element).getAttribute?.("aria-disabled") === "true"
      ) {
        event.preventDefault();
      }
    });
    root.addEventListener("input", event => {
      const { name, value, checked } = event.target as HTMLInputElement;
      const before = roundTrips(this.stack, this.state, this.early).length;
      if (name === "stack") this.stack = value as Stack;
      if (name === "state") this.state = value as State;
      if (name === "early") this.early = checked;
      if (name === "rtt") this.rtt = Number(value);
      const after = roundTrips(this.stack, this.state, this.early).length;
      const delta = `${Math.abs(after - before)} ${after < before ? "fewer" : "more"}`;
      const change =
        after === before ? "The same count" : `That is ${delta} than`;
      this.render(name === "rtt" ? "" : ` ${change} before.`);
    });
  }

  ladder(trips: Trip[]) {
    const y = (index: number) => TOP + index * STEP;
    const middle = (LEFT + RIGHT) / 2;
    const length = Math.hypot(RIGHT - LEFT, STEP / 2);
    const ux = (RIGHT - LEFT) / length;
    const uy = STEP / 2 / length;
    const wire = (
      index: number,
      half: number,
      label: string,
      color: string,
    ) => {
      const dir = half === 0 ? 1 : -1;
      const y1 = y(index) + half * (STEP / 2);
      const y2 = y1 + STEP / 2;
      const [x1, x2] = dir === 1 ? [LEFT, RIGHT] : [RIGHT, LEFT];
      const bx = x2 - dir * ux * 7;
      const by = y2 - uy * 7;
      const head = [
        [x2, y2],
        [bx + uy * 3, by - dir * ux * 3],
        [bx - uy * 3, by + dir * ux * 3],
      ]
        .map(([px, py]) => `${fixed(px)},${fixed(py)}`)
        .join(" ");
      return `<line class="wire" style="stroke: ${color}" x1="${x1}" y1="${y1}" x2="${fixed(bx)}" y2="${fixed(by)}"/><polygon style="fill: ${color}" points="${head}"/><text class="msg" transform="translate(${middle} ${(y1 + y2) / 2}) rotate(${fixed(dir * SLOPE)})" y="-4">${label}</text>`;
    };
    const grid = Array.from({ length: MAX_TRIPS + 1 }, (_, index) => {
      const time = index === 0 ? "0" : `${index * this.rtt} ms`;
      return `<line class="grid" x1="${LEFT}" y1="${y(index)}" x2="${RIGHT}" y2="${y(index)}"/><text class="tick" x="${RIGHT + 7}" y="${y(index) + 3}">${time}</text>`;
    }).join("");
    const wires = trips
      .map(({ phase, out, back }, index) => {
        const { color } = PHASES[phase];
        return wire(index, 0, out, color) + wire(index, 1, back, color);
      })
      .join("");
    const bars = trips
      .map(({ phase }, index) => {
        if (trips[index - 1]?.phase === phase) return "";
        const run = trips.slice(index).findIndex(next => next.phase !== phase);
        const span = (run === -1 ? trips.length - index : run) * STEP;
        const { label, color } = PHASES[phase];
        return `<rect x="${LEFT - 16}" y="${y(index) + 3}" width="4" height="${span - 6}" style="fill: ${color}"/><text class="phase" x="${LEFT - 21}" y="${y(index) + span / 2}">${label}</text>`;
      })
      .join("");
    const end = y(trips.length);
    return `<text class="head-label" x="${LEFT}" y="16">client</text><text class="head-label" x="${RIGHT}" y="16">server</text>${grid}<line class="lane" x1="${LEFT}" y1="24" x2="${LEFT}" y2="${y(MAX_TRIPS) + 6}"/><line class="lane" x1="${RIGHT}" y1="24" x2="${RIGHT}" y2="${y(MAX_TRIPS) + 6}"/>${bars}${wires}<line class="done" x1="${LEFT}" y1="${end}" x2="${RIGHT}" y2="${end}"/><rect class="byte" x="${LEFT - 4}" y="${end - 4}" width="8" height="8"/><text class="mark" x="${LEFT + 9}" y="${end + 13}">first response byte</text>`;
  }

  render(change: string) {
    const { stack, state, rtt } = this;
    const trips = roundTrips(stack, state, this.early);
    const count = (phase: Phase) =>
      trips.filter(item => item.phase === phase).length;
    const total = trips.length;
    const applies = state === "resumed" && stack !== "tls12";
    const rides = applies && this.early;
    const quic = stack === "quic";
    const open = state === "open";

    let note = "";
    if (this.early && !applies) {
      note =
        " 0-RTT does nothing here: it needs a resumed TLS 1.3 or QUIC connection.";
    } else if (rides) {
      note = " The request is in the first flight, so it can be replayed.";
    } else if (applies) {
      note = " Resuming skips the certificate here, not a round trip.";
    } else if (open) {
      note = " Nothing is set up again: this is what reuse buys.";
    }

    const { early, range, output, svg, readout, rows } = this.parts;
    early.setAttribute("aria-disabled", String(!applies));
    range.setAttribute("aria-valuetext", `${rtt} milliseconds per round trip`);
    output.textContent = `${rtt} ms`;
    svg.setAttribute(
      "aria-label",
      `Ladder diagram: ${plural(total)} between client and server before the first response byte, ${total * rtt} milliseconds.`,
    );
    svg.innerHTML = this.ladder(trips);
    readout.textContent = `${STACKS[stack]} on ${STATES[state]}: ${plural(total)} before the first response byte, ${total * rtt} ms at ${rtt} ms each.${change}${note}`;

    const fill = (
      row: HTMLElement,
      phase: Phase,
      used: boolean,
      text: string,
    ) => {
      row.classList.toggle("off", !used);
      (row.firstElementChild as HTMLElement).style.setProperty(
        "--c",
        PHASES[phase].color,
      );
      row.lastElementChild!.textContent = text;
    };
    const done = "already done";
    fill(
      rows.tcp,
      "tcp",
      !quic && !open,
      `TCP handshake: ${quic ? "none, QUIC runs on UDP" : open ? done : plural(1)}`,
    );
    const crypto = count(quic ? "quic" : "tls");
    fill(
      rows.tls,
      quic ? "quic" : "tls",
      crypto > 0,
      `${quic ? "QUIC handshake, TLS 1.3 inside" : "TLS handshake"}: ${open ? done : crypto ? plural(crypto) : "no round trip of its own"}`,
    );
    fill(rows.http, "http", true, `HTTP request and response: ${plural(1)}`);
    rows.total.lastElementChild!.textContent = `Before the first byte: ${plural(total)}, ${total * rtt} ms`;
  }
}

customElements.define("gr-handshake-round-trips", HandshakeRoundTrips);
