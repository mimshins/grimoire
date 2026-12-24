/**
 * <gr-follower-lag> — one leader and two followers drawn as three copies of the
 * same log. The reader writes to the leader, ships writes to each follower one
 * at a time, reads from any node, and can crash the leader. Position carries
 * the meaning: a filled slot is a write that node has applied, so a shorter row
 * is a node that lags. The readout names the guarantee a stale read breaks and
 * the writes a failover loses.
 *
 * Attributes: none. Authoring contract for interactive figures:
 * docs/figures.md. The controls sit in a bar at the top; the log always shows
 * six slots per node and every readout reserves its tallest text, so the
 * figure never shifts.
 */
const SLOTS = 6;
const NODES = ["Leader", "F1", "F2"];
const INTRO =
  "You have written x = 1, 2 and 3. Each follower has applied only part of the log: read from one, or ship it the next write.";

type Read = {
  node: number;
  value: number;
  before: number;
  wrote: number;
  mine: boolean;
  forward: boolean;
};
type Failover = { heir: number; kept: number; lost: number };

const writes = (size: number) => `${size} write${size === 1 ? "" : "s"}`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1.25rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .set, label { display: inline-flex; gap: 0.4rem; align-items: center; }
  label { cursor: pointer; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  [aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  input { margin: 0; accent-color: var(--accent); }
  svg { display: block; width: 100%; max-width: 34rem; height: auto; shape-rendering: crispEdges; }
  .name { fill: var(--text); font: 600 11px var(--font-mono); }
  .note { fill: var(--muted); font: 10px var(--font-mono); }
  .note--bad { fill: var(--critical); }
  .head { fill: var(--muted); font: 10px var(--font-mono); text-anchor: middle; }
  .held { fill: var(--text); font: 600 11px var(--font-mono); }
  .slot { fill: none; stroke: var(--border-strong); stroke-width: 1; }
  .slot--on { fill: var(--series-1); stroke: var(--series-1); }
  .slot--read { stroke: var(--text); stroke-width: 3; }
  .slot--lost { fill: none; stroke: var(--critical); stroke-width: 2; }
  .cross { fill: none; stroke: var(--critical); stroke-width: 1.5; shape-rendering: geometricPrecision; }
  .readout { margin: 1rem 0 0.9rem; min-height: 6em; color: var(--text); }
  dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 0.6rem 1.5rem; margin: 0; font-variant-numeric: tabular-nums; }
  dt { display: flex; gap: 0.5rem; align-items: center; color: var(--text); }
  dd { margin: 0 0 0 calc(8px + 0.5rem); }
  .mark { flex: none; box-sizing: border-box; width: 8px; height: 8px; background: var(--accent); }
  .no .mark { background: none; border: 1px solid var(--border-strong); }
  @media (max-width: 30rem) { .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="write">write</button>
    <span class="set" role="group" aria-label="Ship the next write to a follower">ship to
      <button type="button" data-ship="0">F1</button>
      <button type="button" data-ship="1">F2</button>
    </span>
    <span class="set" role="group" aria-label="Read from a node">read from
      <button type="button" data-read="0">leader</button>
      <button type="button" data-read="1">F1</button>
      <button type="button" data-read="2">F2</button>
    </span>
    <label><input type="checkbox"> F1 synchronous</label>
    <button type="button" data-action="crash">crash leader</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <svg viewBox="0 0 340 136" role="img"></svg>
  <p class="readout" role="status"></p>
  <dl>${"<div><dt><span class='mark'></span><span></span></dt><dd></dd></div>".repeat(3)}</dl>`;

class FollowerLag extends HTMLElement {
  declare parts: {
    buttons: HTMLButtonElement[];
    sync: HTMLInputElement;
    svg: SVGSVGElement;
    readout: HTMLElement;
    facts: HTMLElement[];
  };
  /** Writes in the leader's log. */
  declare log: number;
  /** Writes each follower has applied. */
  declare applied: [number, number];
  /** Whether F1 is synchronous. */
  declare sync: boolean;
  /** Newest value the client has read. */
  declare seen: number;
  declare last: Read | null;
  declare failover: Failover | null;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      buttons: [...root.querySelectorAll("button")],
      sync: root.querySelector("input")!,
      svg: root.querySelector("svg")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      facts: [...root.querySelectorAll<HTMLElement>("dl div")],
    };
    this.reset();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const { action, ship, read } = button.dataset;
      if (ship) this.ship(Number(ship));
      else if (read) this.read(Number(read));
      else this[action as "write" | "crash" | "reset"]();
    });
    root.addEventListener("change", () => this.toggleSync());
  }

  reset() {
    this.log = 3;
    this.applied = [2, 1];
    this.sync = false;
    this.seen = 0;
    this.last = null;
    this.failover = null;
    this.render(INTRO);
  }

  held(node: number) {
    return node === 0 ? this.log : this.applied[node - 1];
  }

  write() {
    this.log++;
    if (this.sync) this.applied[0] = this.log;
    const full = this.log === SLOTS ? " The log is full: reset to go on." : "";
    this.render(
      this.sync
        ? `You wrote x = ${this.log}. The leader waited for F1 before it acknowledged, so F1 already has the write. F2 does not.${full}`
        : `You wrote x = ${this.log}. The leader acknowledged at once, and neither follower has the write yet.${full}`,
    );
  }

  ship(index: number) {
    this.applied[index]++;
    const lag = this.log - this.applied[index];
    this.render(
      `F${index + 1} applied write ${this.applied[index]}. It is ${lag ? `${writes(lag)} behind` : "level with"} the leader.`,
    );
  }

  read(node: number) {
    const value = this.held(node);
    const before = this.seen;
    const mine = value >= this.log;
    const forward = value >= before;
    this.seen = Math.max(before, value);
    this.last = { node, value, before, wrote: this.log, mine, forward };
    const from = `You read x = ${value} from ${node ? NODES[node] : "the leader"}`;
    this.render(
      !forward
        ? `${from} after already seeing x = ${before}. Time went backward: monotonic reads is broken, and your own write is missing too.`
        : !mine
          ? `You wrote x = ${this.log}, then ${from.replace("You ", "")}. Your own write is missing: read-your-writes is broken.`
          : `${from}: the latest write. Nothing is out of order.`,
    );
  }

  toggleSync() {
    const { sync } = this.parts;
    if (this.failover) {
      sync.checked = this.sync;
      return;
    }
    this.sync = sync.checked;
    if (this.sync) this.applied[0] = this.log;
    this.render(
      this.sync
        ? "F1 is now synchronous: the leader waits for it before acknowledging a write, so F1 never lags."
        : "F1 is asynchronous again: the leader acknowledges without waiting for it.",
    );
  }

  crash() {
    const heir = this.applied[0] >= this.applied[1] ? 0 : 1;
    const kept = this.applied[heir];
    const lost = this.log - kept;
    this.failover = { heir, kept, lost };
    const range =
      lost === 1
        ? `write ${this.log} is`
        : `writes ${kept + 1} to ${this.log} are`;
    this.render(
      lost
        ? `The leader crashed holding ${writes(lost)} that no follower had. F${heir + 1} is promoted, and ${range} gone, though the client was told ${lost === 1 ? "it" : "they"} had succeeded.`
        : `The leader crashed. F${heir + 1} had every acknowledged write and is promoted: nothing is lost.`,
    );
  }

  render(message: string) {
    const { log, applied, sync, last, failover } = this;
    const notes = [
      failover ? "down" : "",
      failover?.heir === 0 ? "promoted" : sync ? "sync" : "async",
      failover?.heir === 1 ? "promoted" : "async",
    ];
    const heads = Array.from(
      { length: SLOTS },
      (_, slot) =>
        `<text class="head" x="${79 + slot * 34}" y="10">${slot + 1}</text>`,
    ).join("");
    const rows = NODES.map((name, node) => {
      const y = 18 + node * 40;
      const count = this.held(node);
      const slots = Array.from({ length: SLOTS }, (_, slot) => {
        const x = 66 + slot * 34;
        const lost =
          node === 0 && failover && slot >= failover.kept && slot < log;
        const read = last?.node === node && last.value === slot + 1;
        const kind = lost ? " slot--lost" : slot < count ? " slot--on" : "";
        const cross = lost
          ? `<path class="cross" d="M${x} ${y}l26 26m0 -26l-26 26"/>`
          : "";
        return `<rect class="slot${kind}${read ? " slot--read" : ""}" x="${x}" y="${y}" width="26" height="26"/>${cross}`;
      }).join("");
      const lag = log - count;
      const behind =
        node === 0 || failover ? "" : lag ? `${lag} behind` : "level";
      return `<text class="name" x="0" y="${y + 12}">${name}</text><text class="note${notes[node] === "down" ? " note--bad" : ""}" x="0" y="${y + 24}">${notes[node]}</text>${slots}<text class="held" x="276" y="${y + 12}">x = ${count}</text><text class="note" x="276" y="${y + 24}">${behind}</text>`;
    }).join("");

    const { buttons, sync: box, svg, readout, facts } = this.parts;
    svg.setAttribute(
      "aria-label",
      `The leader holds ${writes(log)}, F1 has applied ${applied[0]} and F2 has applied ${applied[1]}.${failover ? " The leader is down." : ""}`,
    );
    svg.innerHTML = `<text class="note" x="0" y="10">write</text>${heads}${rows}`;
    readout.textContent = message;

    const over = Boolean(failover);
    buttons.forEach(button => {
      const { action, ship } = button.dataset;
      const blocked =
        action === "reset"
          ? false
          : over ||
            (action === "write" && log >= SLOTS) ||
            (ship !== undefined && applied[Number(ship)] >= log);
      button.setAttribute("aria-disabled", String(blocked));
    });
    box.checked = sync;
    box.setAttribute("aria-disabled", String(over));

    const exposed = log - Math.max(...applied);
    const word = (ok: boolean | undefined, pending: boolean) =>
      pending ? "no read yet" : ok ? "holds" : "broken";
    const rowsOfFacts: [boolean, string, string][] = [
      [
        !last || last.mine,
        `Read-your-writes: ${word(last?.mine, !last)}`,
        last
          ? `last read: wrote ${last.wrote}, got ${last.value}`
          : "read after a write to test it",
      ],
      [
        !last || last.forward,
        `Monotonic reads: ${word(last?.forward, !last)}`,
        last?.before
          ? `last read: saw ${last.before}, then got ${last.value}`
          : "read twice to test it",
      ],
      failover
        ? [
            failover.lost === 0,
            `Lost in failover: ${writes(failover.lost)}`,
            `F${failover.heir + 1} took over at x = ${failover.kept}`,
          ]
        : [
            exposed === 0,
            `At risk in failover: ${writes(exposed)}`,
            "not on any follower yet",
          ],
    ];
    facts.forEach((fact, i) => {
      const [ok, title, detail] = rowsOfFacts[i];
      fact.classList.toggle("no", !ok);
      fact.querySelector("dt")!.lastChild!.textContent = title;
      fact.querySelector("dd")!.textContent = detail;
    });
  }
}

customElements.define("gr-follower-lag", FollowerLag);
