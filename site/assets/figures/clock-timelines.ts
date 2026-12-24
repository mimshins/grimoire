/**
 * <gr-clock-timelines> — three processes on parallel timelines running a fixed
 * script of local events and messages. Step through the events, switch between
 * wall clocks, Lamport clocks, and vector clocks, and compare two events: the
 * verdict says whether one happened before the other or they are concurrent,
 * and whether the chosen clock can tell. Position carries the meaning (left is
 * earlier, a slanted line is a message) and every timestamp is text.
 *
 * Attributes: `scenario` ("events" or "writes") and `clock` ("wall", "lamport",
 * or "vector"). Contract: docs/figures.md — one control bar at the top, and
 * both readouts have a reserved size, so the figure never shifts.
 */
type Clock = "wall" | "lamport" | "vector";
type Kind = "send" | "local" | "receive";
type ClockEvent = {
  row: number;
  col: number;
  kind: Kind;
  alias?: string;
  /** The send that a receive takes its message from. */
  from?: ClockEvent;
  /** Position among its process's events, from 1. */
  nth: number;
  name: string;
  /** The process's Lamport counter before this event. */
  was: number;
  lamport: number;
  vector: number[];
  wall: number;
};

const ROWS = ["A", "B", "C"];
const Y = [42, 104, 166];
const X = (col: number) => 54 + col * 44;
const ZERO = [0, 0, 0];
const CLOCKS = { wall: "wall clock", lamport: "Lamport", vector: "vector" };
const SCENARIOS: Record<
  string,
  [script: string, skew: number[], picks: string]
> = {
  events: ["A0 C0 A1>B2 C2>B4 A3 B5>A6 C5", [0, -25, 12], "c3 b2"],
  writes: ["B0=w1 B1>A2 B2>C3 A3=w2 A4>B5 C4=w3 C5>B6", [-45, 0, 15], "w1 w2"],
};

const offset = (ms: number) =>
  ms === 0 ? "exact" : `${ms > 0 ? "+" : "−"}${Math.abs(ms)}\u00a0ms`;
const within = (u: ClockEvent, v: ClockEvent) =>
  u.vector.every((n, i) => n <= v.vector[i]);
const ahead = (u: ClockEvent, v: ClockEvent) =>
  u.vector.findIndex((n, i) => n > v.vector[i]);
const place = (at: string, etc: Pick<ClockEvent, "kind" | "alias" | "from">) =>
  ({ row: ROWS.indexOf(at[0]), col: +at[1], ...etc }) as ClockEvent;

function build(script: string, skew: number[]) {
  const events: ClockEvent[] = [];
  for (const token of script.split(" ")) {
    const [path, alias] = token.split("=");
    const [from, to] = path.split(">");
    const sent = place(from, { kind: to ? "send" : "local", alias });
    events.push(sent);
    if (to) events.push(place(to, { kind: "receive", from: sent }));
  }
  events.sort((a, b) => a.col - b.col || a.row - b.row);
  const last: ClockEvent[] = [];
  for (const event of events) {
    const { row, from } = event;
    const [own, got] = [last[row]?.vector ?? ZERO, from?.vector ?? ZERO];
    event.nth = (last[row]?.nth ?? 0) + 1;
    event.name = event.alias ?? `${ROWS[row].toLowerCase()}${event.nth}`;
    event.was = last[row]?.lamport ?? 0;
    event.lamport = Math.max(event.was, from?.lamport ?? 0) + 1;
    event.vector = own.map(
      (n, i) =>
        Math.max(n, got[i]) + ((i === row) as number | boolean as number),
    );
    event.wall = 100 + event.col * 10 + skew[row];
    last[row] = event;
  }
  return events;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls, .group { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; }
  .controls { margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button, select { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  select { padding-inline: 0.4rem; }
  button:hover:not([aria-disabled="true"]), select:hover { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { margin: 0; accent-color: var(--accent); }
  svg { display: block; width: 100%; max-width: 42rem; height: auto; margin-inline: auto; shape-rendering: crispEdges; }
  text { font: 10.5px var(--font-mono); fill: var(--text); }
  .lane { stroke: var(--chart-grid); }
  .proc { font-weight: 600; font-size: 12px; }
  .skew { font-size: 8.5px; fill: var(--text-2); }
  .msg { stroke: var(--border-strong); stroke-dasharray: 3 3; shape-rendering: geometricPrecision; }
  .msg.ran { stroke: var(--text-2); stroke-dasharray: none; }
  .tip { fill: var(--border-strong); }
  .tip.ran { fill: var(--text-2); }
  .ev { fill: var(--surface); stroke: var(--border-strong); stroke-dasharray: 2 2; }
  .ev.ran { stroke: var(--c); stroke-dasharray: none; }
  .ev.now { fill: var(--surface-2); }
  .ev.picked { stroke: var(--text); stroke-width: 2.5; }
  .stamp, .name { text-anchor: middle; }
  .name { font-size: 9.5px; fill: var(--text-2); }
  .name.picked { fill: var(--text); font-weight: 700; text-decoration: underline; }
  p { margin: 0.9rem 0 0; min-height: 3em; color: var(--text); }
  p + p { padding-top: 0.6rem; border-top: 1px solid var(--border); min-height: 4.5em; }
  b { margin-right: 0.5rem; color: var(--text-2); font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; }
  @container (max-width: 40rem) { p { min-height: 4.5em; } p + p { min-height: 6em; } }
  @container (max-width: 27rem) { p { min-height: 7.5em; } p + p { min-height: 9em; } }
  @container (max-width: 17rem) { p { min-height: 12em; } p + p { min-height: 15em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="start">↺ start over</button>
    <button type="button" data-action="back">◂ back</button>
    <button type="button" data-action="step">step ▸</button>
    <span class="group" role="radiogroup" aria-label="Clock">
      <label><input type="radio" name="clock" value="wall"> wall clock</label>
      <label><input type="radio" name="clock" value="lamport"> Lamport</label>
      <label><input type="radio" name="clock" value="vector"> vector</label>
    </span>
    <span class="group">
      <label>compare <select data-pick="0" aria-label="First event"></select></label>
      <label>with <select data-pick="1" aria-label="Second event"></select></label>
    </span>
  </div>
  <svg viewBox="0 0 340 192" role="img"></svg>
  <p class="readout" role="status"><b>step</b><span></span></p>
  <p class="verdict" aria-live="polite"><b>compare</b><span></span></p>`;

class ClockTimelines extends HTMLElement {
  declare skew: number[];
  declare events: ClockEvent[];
  /** Number of events that have run. */
  declare step: number;
  declare clock: Clock;
  /** Names of the two events to compare. */
  declare picks: string[];
  declare hint: string;
  declare parts: {
    start: HTMLButtonElement;
    back: HTMLButtonElement;
    next: HTMLButtonElement;
    svg: SVGSVGElement;
    readout: HTMLElement;
    verdict: HTMLElement;
  };

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const find = <E extends Element = HTMLElement>(selector: string) =>
      root.querySelector<E>(selector)!;
    const clock = this.getAttribute("clock");
    const scenario = this.getAttribute("scenario")!;
    const [script, skew, picks] = Object.hasOwn(SCENARIOS, scenario)
      ? SCENARIOS[scenario]
      : SCENARIOS.events;
    this.skew = skew;
    this.events = build(script, skew);
    this.step = this.events.length;
    this.clock = Object.hasOwn(CLOCKS, clock!) ? (clock as Clock) : "lamport";
    this.picks = picks.split(" ");
    this.hint = `All ${this.step} events have run. Press start over, then step, to watch each timestamp being made.`;
    this.parts = {
      start: find<HTMLButtonElement>('[data-action="start"]'),
      back: find<HTMLButtonElement>('[data-action="back"]'),
      next: find<HTMLButtonElement>('[data-action="step"]'),
      svg: find<SVGSVGElement>("svg"),
      readout: find(".readout span"),
      verdict: find(".verdict span"),
    };
    root.querySelectorAll("select").forEach((select, i) => {
      for (const { name } of this.events) select.add(new Option(name));
      select.value = this.picks[i];
    });
    find<HTMLInputElement>(`input[value="${this.clock}"]`).checked = true;
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const move = { start: -this.step, back: -1, step: 1 };
      this.step += move[button.dataset.action as keyof typeof move];
      this.hint = "";
      this.render();
    });
    root.addEventListener("change", event => {
      const { pick } = (event.target as HTMLElement).dataset;
      if (pick) {
        this.picks[Number(pick)] = (event.target as HTMLSelectElement).value;
      } else this.clock = (event.target as HTMLInputElement).value as Clock;
      this.hint = "";
      this.render();
    });
  }

  describe(event: ClockEvent) {
    const { name, kind, from } = event;
    const where = ROWS[event.row];
    const what = kind === "send" ? "a send" : "a local event";
    if (this.clock === "wall") {
      const early = from && event.wall < from.wall;
      return `${name} reads ${where}'s wall clock (${offset(this.skew[event.row])}): ${event.wall} ms.${early ? ` The message left at ${from.wall} ms, so it seems to arrive before it was sent.` : ""}`;
    }
    if (this.clock === "lamport") {
      return kind === "receive"
        ? `${name} receives a message stamped ${from!.lamport}: max(${event.was}, ${from!.lamport}) + 1 = ${event.lamport}.`
        : `${name} is ${what} on ${where}: its counter goes from ${event.was} to ${event.lamport}${kind === "send" ? ", and the message carries that number" : ""}.`;
    }
    return kind === "receive"
      ? `${name} receives [${from!.vector}]: ${where} keeps the larger number in each entry, then adds one to its own, giving [${event.vector}].`
      : `${name} is ${what} on ${where}: it adds one to its own entry, giving [${event.vector}]${kind === "send" ? ", and the message carries the whole vector" : ""}.`;
  }

  compare() {
    const [a, b] = this.picks.map(name =>
      this.events.find(event => event.name === name)!,
    );
    if (a === b) return "Pick two different events to compare.";
    if (Math.max(this.events.indexOf(a), this.events.indexOf(b)) >= this.step) {
      return `Step forward until both ${a.name} and ${b.name} have run.`;
    }
    const [x, y] = within(b, a) ? [b, a] : [a, b];
    const ordered = within(x, y);
    if (this.clock === "wall") {
      const [lo, hi] = x.wall <= y.wall ? [x, y] : [y, x];
      if (!ordered)
        return `${x.name} and ${y.name} are concurrent: neither could know of the other. The wall clocks still rank ${lo.name} (${lo.wall} ms) before ${hi.name} (${hi.wall} ms), and a different skew could flip that.`;
      return x.wall < y.wall
        ? `${x.name} happened before ${y.name}, and the wall clocks agree: ${x.wall} ms < ${y.wall} ms.`
        : `${x.name} happened before ${y.name}, but the wall clocks say the opposite: ${y.name} is stamped ${y.wall} ms and ${x.name} ${x.wall} ms. Sorted by timestamp, the effect comes first.`;
    }
    if (this.clock === "lamport") {
      if (ordered)
        return `${x.name} happened before ${y.name}, and the counters agree: ${x.lamport} < ${y.lamport}. A Lamport clock never ranks an effect before its cause.`;
      const tie = x.lamport === y.lamport;
      const [lo, hi] =
        x.lamport < y.lamport || (tie && x.row < y.row) ? [x, y] : [y, x];
      return tie
        ? `${x.name} and ${y.name} are concurrent and both carry ${lo.lamport}. The tie goes to the process named first, so ${lo.name} is ranked first: consistent, but arbitrary.`
        : `${x.name} and ${y.name} are concurrent, yet the counters rank ${lo.name} first: ${lo.lamport} < ${hi.lamport}. Nothing in the two numbers says that order is arbitrary.`;
    }
    if (ordered)
      return `[${x.vector}] is no larger than [${y.vector}] in any entry, so ${x.name} happened before ${y.name}.`;
    const [i, j] = [ahead(x, y), ahead(y, x)];
    return `${x.name} is ahead in ${ROWS[i]}'s entry (${x.vector[i]} > ${y.vector[i]}) and ${y.name} is ahead in ${ROWS[j]}'s (${y.vector[j]} > ${x.vector[j]}). Neither vector contains the other, so the events are concurrent.`;
  }

  render() {
    const { events, step, picks, parts } = this;
    const wall = this.clock === "wall";
    const lanes = Y.map(
      (y, row) =>
        `<line class="lane" x1="18" x2="338" y1="${y}" y2="${y}"/><text class="proc" x="2" y="${y + 4}">${ROWS[row]}</text><text class="skew" x="2" y="${y + 17}">${wall ? offset(this.skew[row]) : ""}</text>`,
    );
    const messages = events.map((event, i) => {
      if (!event.from) return "";
      const down = event.row > event.from.row ? 1 : -1;
      const [x, y] = [X(event.col), Y[event.row] - 9 * down];
      const ran = i < step ? " ran" : "";
      return `<line class="msg${ran}" x1="${X(event.from.col)}" y1="${Y[event.from.row] + 9 * down}" x2="${x}" y2="${y}"/><rect class="tip${ran}" x="${x - 3}" y="${y - 3 - 3 * down}" width="6" height="6"/>`;
    });
    const boxes = events.map((event, i) => {
      const [x, y] = [X(event.col), Y[event.row]];
      const peer = event.from ?? events.find(other => other.from === event);
      const above = event.row === 0 || (event.row === 1 && peer?.row === 2);
      const picked = picks.includes(event.name) ? " picked" : "";
      const state = `${i < step ? " ran" : ""}${i === step - 1 ? " now" : ""}${picked}`;
      return `<rect class="ev${state}" style="--c: var(--series-${event.row + 1})" x="${x - 20}" y="${y - 9}" width="40" height="18"/><text class="stamp" x="${x}" y="${y + 3.5}">${i < step ? event[this.clock] : ""}</text><text class="name${picked}" x="${x}" y="${above ? y - 14 : y + 20}">${event.name}</text>`;
    });
    const label = `Three timelines with ${events.length} events, ${step} of them run, showing ${CLOCKS[this.clock]} timestamps.`;
    parts.svg.innerHTML = [...lanes, ...messages, ...boxes].join("");
    parts.svg.setAttribute("aria-label", label);
    const empty = "No event has run yet. Press step to run the first one.";
    const current = `${step} of ${events.length}: ${step && this.describe(events[step - 1])}`;
    parts.readout.textContent = this.hint || (step ? current : empty);
    parts.verdict.textContent = this.compare();
    parts.start.setAttribute("aria-disabled", String(step === 0));
    parts.back.setAttribute("aria-disabled", String(step === 0));
    parts.next.setAttribute("aria-disabled", String(step === events.length));
  }
}

customElements.define("gr-clock-timelines", ClockTimelines);
