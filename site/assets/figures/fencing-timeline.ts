/**
 * <gr-fencing-timeline> — two clients, a lock service, and a storage service on
 * one time axis. Client 1 takes a 10-second lease with token 7 and stalls; the
 * reader sets how long, and whether storage checks fencing tokens, then steps
 * through the five events. Position on the time axis is the primary encoding:
 * a stall that runs past the dashed line outlived the lease. Every outcome is
 * also stated in the readout and the list.
 *
 * Attributes: `stall` (initial stall in seconds, 0–16, even), `fencing`
 * (present: storage checks tokens). Authoring contract: docs/figures.md. The
 * controls sit in a bar at the top; the drawing has a fixed size and the
 * readout and the list reserve their tallest text, so the figure never shifts.
 */
const LEASE = 10;
const STALL_AT = 3;
const WRITE_2 = 12;
const LOCK = 40;
const ONE = 86;
const STORE = 132;
const TWO = 178;
const x = (seconds: number) => 62 + 13.5 * seconds;

type Result = "accepted" | "rejected" | "stale";
/** One event on the time axis: its id, its second, and its sentence. */
type Moment = [kind: string, at: number, text: string];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); color: var(--text); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { margin: 0; accent-color: var(--accent); }
  input[type="range"] { flex: 0 1 8rem; min-width: 5rem; }
  output { min-width: 2.6em; font-weight: 600; font-variant-numeric: tabular-nums; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 23rem) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
  svg { display: block; width: 100%; height: auto; shape-rendering: crispEdges; }
  text { font: 9px var(--font-mono); fill: var(--text-2); }
  .lane { fill: var(--muted); font-size: 8px; letter-spacing: 0.06em; text-transform: uppercase; }
  .tick { fill: var(--muted); text-anchor: middle; }
  .grid { stroke: var(--chart-grid); stroke-width: 1; }
  .life { stroke: var(--border-strong); stroke-width: 1; }
  .ends { stroke: var(--text-2); stroke-width: 1; stroke-dasharray: 4 3; }
  .seg { fill: var(--surface); stroke-width: 1.5; }
  .work { stroke-width: 4; }
  .c1 { stroke: var(--series-1); }
  .c2 { stroke: var(--series-2); }
  .mid { text-anchor: middle; fill: var(--text); }
  .stall { fill: var(--surface); stroke: var(--text-2); stroke-width: 1; stroke-dasharray: 3 2; }
  .wire { fill: none; stroke: var(--text-2); stroke-width: 1.5; }
  .tip, .now { fill: var(--text); }
  .cross { fill: none; stroke: var(--critical); stroke-width: 2; }
  .box { fill: var(--surface); stroke-width: 1.5; }
  .box--stale { stroke: var(--critical); stroke-dasharray: 3 2; }
  .strong { fill: var(--text); font-weight: 600; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
  li { min-height: 4.5em; }
  li b { display: block; font-weight: 500; font-size: 0.6875rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  li span { color: var(--text); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="back">◂ back</button>
    <button type="button" data-action="step">step ▸</button>
    <label for="stall">client 1 stalls</label>
    <input id="stall" type="range" min="0" max="16" step="2">
    <output for="stall"></output>
    <label><input type="checkbox"> storage checks tokens</label>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <svg viewBox="0 0 346 212" role="img"></svg>
    <ul>
      <li><b>file in storage</b><span data-part="file"></span></li>
      <li><b>highest token storage has seen</b><span data-part="seen"></span></li>
      <li><b>outcome</b><span data-part="verdict"></span></li>
    </ul>
  </div>`;

const FRAME =
  [0, 5, 10, 15, 20]
    .map(
      t =>
        `<text class="tick" x="${x(t)}" y="9">${t}${t === 20 ? " s" : ""}</text><path class="grid" d="M${x(t)} 18V192"/>`,
    )
    .join("") +
  ["lock svc", "client 1", "storage", "client 2"]
    .map(
      (name, i) =>
        `<text class="lane" x="2" y="${LOCK + 46 * i + 3}">${name}</text><path class="life" d="M${x(0)} ${LOCK + 46 * i}H${x(20)}"/>`,
    )
    .join("");
const GRANT =
  "The lock service grants the lock to client 1: token 7, on a lease that ends at 10 s.";
const EXPIRE =
  "Lease 7 expires. The lock service grants the lock to client 2 with token 8.";
const WOKE =
  "Client 1 wakes, still believing it holds the lock, and writes A with token 7.";

const segment = (from: number, to: number, who: number, token: number) =>
  `<rect class="seg c${who}" x="${x(from)}" y="${LOCK - 9}" width="${x(to) - x(from)}" height="18"/><text class="mid" x="${(x(from) + x(to)) / 2}" y="${LOCK + 3}">${token} → client ${who}</text>`;

function write(
  at: number,
  from: number,
  who: number,
  token: number,
  result: Result,
) {
  const down = from < STORE ? 1 : -1;
  const hit = STORE - 7 * down;
  const end = result === "rejected" ? hit - 6 * down : hit;
  const flip = at > x(15) || (at > x(5) && at < x(LEASE));
  const mark =
    result === "rejected"
      ? `<path class="cross" d="M${at - 4} ${hit - 4}l8 8m0 -8l-8 8"/>`
      : `<rect class="box c${who}${result === "stale" ? " box--stale" : ""}" x="${at - 5.5}" y="${STORE - 5.5}" width="11" height="11"/><text class="mid" x="${at}" y="${STORE + 3}">${who === 1 ? "A" : "B"}</text>`;
  return `<path class="wire" d="M${at} ${from}V${end - 6 * down}"/><path class="tip" d="M${at} ${end}l-4 ${-7 * down}h8z"/>${mark}<text class="strong" x="${at + (flip ? -7 : 7)}" y="${(from + STORE) / 2 + 3}" text-anchor="${flip ? "end" : "start"}">${token} ${result}</text>`;
}

class FencingTimeline extends HTMLElement {
  declare parts: {
    back: HTMLButtonElement;
    next: HTMLButtonElement;
    range: HTMLInputElement;
    check: HTMLInputElement;
    output: HTMLOutputElement;
    svg: SVGSVGElement;
    readout: HTMLElement;
    file: HTMLElement;
    seen: HTMLElement;
    verdict: HTMLElement;
  };
  declare stall: number;
  declare fencing: boolean;
  declare step: number;
  /** True when the last input moved the stall or the fencing check. */
  declare changed?: boolean;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const part = (name: string) =>
      root.querySelector<HTMLElement>(`[data-part="${name}"]`)!;
    this.parts = {
      back: root.querySelector<HTMLButtonElement>('[data-action="back"]')!,
      next: root.querySelector<HTMLButtonElement>('[data-action="step"]')!,
      range: root.querySelector<HTMLInputElement>('input[type="range"]')!,
      check: root.querySelector<HTMLInputElement>('input[type="checkbox"]')!,
      output: root.querySelector("output")!,
      svg: root.querySelector("svg")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      file: part("file"),
      seen: part("seen"),
      verdict: part("verdict"),
    };
    const asked = Number(this.getAttribute("stall") ?? 12);
    const initial = Number.isNaN(asked) ? 12 : asked;
    this.stall = Math.max(0, Math.min(16, Math.round(initial / 2) * 2));
    this.fencing = this.hasAttribute("fencing");
    this.step = 5;
    this.parts.range.value = String(this.stall);
    this.parts.check.checked = this.fencing;
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.step += button.dataset.action === "back" ? -1 : 1;
      this.changed = false;
      this.render();
    });
    root.addEventListener("input", () => {
      this.stall = Number(this.parts.range.value);
      this.fencing = this.parts.check.checked;
      this.step = 5;
      this.changed = true;
      this.render();
    });
  }

  events() {
    const late = STALL_AT + this.stall;
    const result: Result =
      late < WRITE_2 ? "accepted" : this.fencing ? "rejected" : "stale";
    const told = {
      accepted:
        late < LEASE
          ? `Client 1 writes A with token 7, ${LEASE - late} s before its lease ends. Storage accepts it.`
          : `Client 1 wakes and writes A with token 7, ${late - LEASE} s after its lease ended. Storage has heard nothing from client 2 yet, so it accepts the write, checking or not.`,
      rejected: `${WOKE} Storage has already seen token 8, so it rejects the write.`,
      stale: `${WOKE} Storage does not check tokens, so the stale write replaces B.`,
    };
    const stall = `Client 1 checks its lease, sees 7 s left, and ${this.stall ? `then stalls for ${this.stall} s` : "does not stall"}.`;
    const second = `Client 2 writes B with token 8. Storage accepts it${this.fencing ? " and remembers 8 as the highest token it has seen" : ""}.`;
    const rest = (
      [
        ["w1", late, told[result]],
        ["expire", LEASE, EXPIRE],
        ["w2", WRITE_2, second],
      ] as Moment[]
    ).toSorted((a, b) => a[1] - b[1]);
    const list: Moment[] = [
      ["grant", 0, GRANT],
      ["stall", STALL_AT, stall],
      ...rest,
    ];
    return { late, result, list };
  }

  render() {
    const { late, result, list } = this.events();
    const shown = list.slice(0, this.step).map(([kind]) => kind);
    const has = (kind: string) => shown.includes(kind);
    const done = this.step === list.length;
    let drawing = FRAME;
    if (has("grant")) {
      drawing += `${segment(0, LEASE, 1, 7)}<path class="work c1" d="M${x(0)} ${ONE}H${x(STALL_AT)}"/><path class="ends" d="M${x(LEASE)} 18V196"/><text class="tick" x="${x(LEASE)}" y="207">lease 7 ends</text>`;
    }
    if (has("stall") && this.stall) {
      drawing += `<rect class="stall" x="${x(STALL_AT)}" y="${ONE - 6}" width="${x(late) - x(STALL_AT)}" height="12"/><text x="${x(STALL_AT)}" y="${ONE - 11}">stalled ${this.stall} s</text>`;
    }
    if (has("expire")) {
      drawing += `${segment(LEASE, 20, 2, 8)}<path class="work c2" d="M${x(LEASE)} ${TWO}H${x(WRITE_2)}"/>`;
    }
    if (has("w2")) drawing += write(x(WRITE_2), TWO - 4, 2, 8, "accepted");
    if (has("w1")) drawing += write(x(late), ONE + 8, 1, 7, result);
    const told = this.changed
      ? list.find(([kind]) => kind === "w1")
      : list[this.step - 1];
    if (told) drawing += `<path class="now" d="M${x(told[1])} 20l-4 -6h8z"/>`;

    const first = shown.indexOf("w1");
    const second = shown.indexOf("w2");
    const file =
      first < 0 && second < 0
        ? "Empty."
        : second < 0
          ? "A, written by client 1."
          : first < 0 || result === "rejected"
            ? "B, written by client 2."
            : result === "stale"
              ? "A, from client 1's stale write. Client 2's B is lost."
              : "B, written by client 2 after client 1's A.";
    const seen = second >= 0 ? "8" : first >= 0 ? "7" : "None yet.";
    const verdict = {
      accepted:
        late < LEASE
          ? "Safe: client 1 finished inside its lease."
          : "Safe, by luck: the late write still arrived in token order.",
      rejected: "Safe: the stale write was refused.",
      stale: "Corrupted: a write from an expired lease landed last.",
    };

    const { back, next, output, svg, readout } = this.parts;
    svg.innerHTML = drawing;
    svg.setAttribute(
      "aria-label",
      `Timeline of a 10-second lease. Client 1 stalls for ${this.stall} seconds; storage ${this.fencing ? "checks" : "does not check"} tokens. ${done ? verdict[result] : ""}`,
    );
    output.textContent = `${this.stall} s`;
    readout.textContent = told
      ? `t = ${told[1]} s. ${told[2]}`
      : "Nothing has happened yet. Press step to hand the lock to client 1.";
    this.parts.file.textContent = file;
    this.parts.seen.textContent = this.fencing ? seen : "Not tracked.";
    this.parts.verdict.textContent = done
      ? verdict[result]
      : "Not decided yet: keep stepping.";
    back.setAttribute("aria-disabled", String(this.step === 0));
    next.setAttribute("aria-disabled", String(done));
  }
}

customElements.define("gr-fencing-timeline", FencingTimeline);
