/**
 * <gr-job-lease> — two workers and one job. Worker A claims it for a lease; the
 * reader crashes or pauses A, sets the lease length and turns heartbeats on or
 * off, and sees when worker B takes over, whether the job's effect happens once
 * or twice, and how late it is.
 *
 * Attributes: `lease` (initial lease in seconds, one of the options).
 * Authoring contract for interactive figures: docs/figures.md.
 */
const RUN = 12; // seconds of work
const FAIL_AT = 4;
const PAUSE = 20;
const END = 75;
const LEASES = [5, 15, 30, 60];
const EVENTS = [
  ["none", "nothing goes wrong"],
  ["crash", `A crashes at ${FAIL_AT} s`],
  ["pause", `A pauses for ${PAUSE} s at ${FAIL_AT} s`],
];

/**
 * A renews every lease/3 while it runs; a renewal that falls due during a pause
 * happens on waking. B claims the moment the lease has expired and the job is
 * not done. A does not look at its claim again before the effect.
 */
function simulate(lease: number, event: string, beats: boolean) {
  const resume = event === "pause" ? FAIL_AT + PAUSE : 0;
  const aEnd =
    event === "crash" ? Infinity : RUN + (event === "pause" ? PAUSE : 0);
  let expiry = lease;
  const renewals: number[] = [];
  if (beats) {
    let due = lease / 3;
    while (due < aEnd) {
      let at = due;
      if (event === "crash" && at >= FAIL_AT) break;
      if (event === "pause" && at >= FAIL_AT && at < resume) at = resume;
      if (at >= expiry) break;
      expiry = at + lease;
      renewals.push(at);
      due = at + lease / 3;
    }
  }
  const taken = aEnd > expiry ? expiry : null;
  return {
    aEnd,
    expiry,
    renewals,
    taken,
    bEnd: taken === null ? null : taken + RUN,
  };
}

const sec = (value: number) => `${Math.round(value)} s`;
const pct = (value: number) => `${((value / END) * 100).toFixed(2)}%`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .row { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); gap: 0.6rem; align-items: center; margin-bottom: 0.5rem; }
  .track { position: relative; height: 1.9rem; border-bottom: 1px solid var(--border); }
  .seg { position: absolute; top: 0.2rem; bottom: 0.2rem; box-sizing: border-box; border: 1px solid var(--series-1); overflow: hidden; white-space: nowrap; text-align: center; color: var(--text); }
  .seg.pause { border: 1px dashed var(--series-2); }
  .seg.lease { border-color: var(--border-strong); }
  .mark { position: absolute; top: 0.2rem; bottom: 0.2rem; width: 1.2rem; margin-left: -0.6rem; box-sizing: border-box; border: 1px solid var(--text); background: var(--surface); color: var(--text); text-align: center; line-height: 1.4rem; }
  .mark.lost { border-style: dashed; }
  .tick { position: absolute; bottom: 0; height: 0.45rem; border-left: 1px solid var(--text); }
  .axis { position: relative; height: 1.4rem; }
  .axis span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
  .axis span:first-child { transform: none; }
  .axis span:last-child { transform: translateX(-100%); }
  .readout { margin: 0.75rem 0 0; min-height: 6em; color: var(--text); }
  @media (max-width: 30rem) { .row { grid-template-columns: 3.2rem minmax(0, 1fr); } .readout { min-height: 10.5em; } }
  @media print { .controls { display: none; } }
`);

const span = (kind: string, from: number, to: number, text = "") =>
  `<span class="seg ${kind}" style="left:${pct(from)};width:${pct(Math.min(to, END) - from)}">${text}</span>`;
const mark = (at: number, text: string, kind = "") =>
  `<span class="mark ${kind}" style="left:${pct(at)}">${text}</span>`;

class JobLease extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    const initial = Number(this.getAttribute("lease"));
    const lease = LEASES.includes(initial) ? initial : 15;
    root.innerHTML = `
      <div class="controls">
        <label>Lease <select data-lease>${LEASES.map(v => `<option value="${v}"${v === lease ? " selected" : ""}>${v} s</option>`).join("")}</select></label>
        <label>Event <select data-event>${EVENTS.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></label>
        <label><input type="checkbox" data-beats checked> A sends heartbeats</label>
      </div>
      <div aria-hidden="true">
        <div class="row"><span>lease of A</span><div class="track" data-track="lease"></div></div>
        <div class="row"><span>worker A</span><div class="track" data-track="a"></div></div>
        <div class="row"><span>worker B</span><div class="track" data-track="b"></div></div>
        <div class="row"><span>seconds</span><div class="axis">${[0, 15, 30, 45, 60, 75].map(v => `<span style="left:${pct(v)}">${v}</span>`).join("")}</div></div>
      </div>
      <p class="readout" role="status"></p>`;
    root.addEventListener("change", () => this.draw());
    this.draw();
  }

  draw() {
    const root = this.shadowRoot!;
    const lease = Number(
      root.querySelector<HTMLSelectElement>("[data-lease]")!.value,
    );
    const event = root.querySelector<HTMLSelectElement>("[data-event]")!.value;
    const beats = root.querySelector<HTMLInputElement>("[data-beats]")!.checked;
    const run = simulate(lease, event, beats);
    const { aEnd, expiry, taken, bEnd } = run;
    const track = (name: string) =>
      root.querySelector(`[data-track="${name}"]`)!;

    track("lease").innerHTML =
      span("lease", 0, Math.min(expiry, aEnd)) +
      run.renewals
        .map(at => `<span class="tick" style="left:${pct(at)}"></span>`)
        .join("");

    let a;
    if (event === "crash") a = span("", 0, FAIL_AT) + mark(FAIL_AT, "✕");
    else if (event === "pause")
      a =
        span("", 0, FAIL_AT) +
        span("pause", FAIL_AT, FAIL_AT + PAUSE, "paused") +
        span("", FAIL_AT + PAUSE, aEnd);
    else a = span("", 0, aEnd);
    if (aEnd !== Infinity) a += mark(aEnd, "✓", taken === null ? "" : "lost");
    track("a").innerHTML = a;
    track("b").innerHTML =
      taken === null ? "" : span("", taken, bEnd!) + mark(bEnd!, "✓");

    let text;
    if (taken === null) {
      text = `The effect happens once, at ${sec(aEnd)}. B never gets the job: A was done, or had renewed, before the lease ran out.`;
    } else if (aEnd === Infinity) {
      text = `The effect happens once. The lease of the dead worker runs out at ${sec(taken)}, B claims the job and finishes at ${sec(bEnd!)}, ${sec(bEnd! - RUN)} later than a healthy run.`;
    } else {
      text = `The effect happens TWICE. The lease ran out at ${sec(taken)} with A still alive, so B claimed the job: effects at ${[
        aEnd,
        bEnd!,
      ]
        .toSorted((x, y) => x - y)
        .map(sec)
        .join(
          " and ",
        )}. The store refuses A's "done", but cannot undo what A did.`;
    }
    root.querySelector(".readout")!.textContent = text;
  }
}

customElements.define("gr-job-lease", JobLease);
