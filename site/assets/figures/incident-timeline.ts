/**
 * <gr-incident-timeline> — an incident the reader steers. Pick what really
 * broke, then choose actions one at a time. The log records each action with its
 * time, and the shaded area (share of requests failing × minutes) is the user
 * harm. A toy model: every duration and share is a given, mirrored in
 * `scripts/experiments/incident-response.ts`.
 *
 * Attributes: `cause` (release, flag, region, data, surge).
 * Authoring contract for interactive figures: docs/figures.md.
 */
const PAGE = 5;
const SURGE_END = 60;
const SPAN = 80;
const BROKEN = 40;
const SHED = 10;

const CAUSES = {
  release: { label: "a bug in the new release", cure: "rollback" },
  flag: { label: "a wrong flag setting", cure: "flag" },
  region: { label: "one region's database failed", cure: "failover" },
  data: { label: "an old bad record", cure: "fix" },
  surge: { label: "a traffic surge", cure: "shed" },
} as const;

const ACTIONS = {
  diagnose: { button: "diagnose 15m", done: "diagnosed", minutes: 15 },
  rollback: { button: "roll back 10m", done: "rolled back", minutes: 10 },
  flag: { button: "flag off 2m", done: "flag off", minutes: 2 },
  shed: { button: "shed load 5m", done: "shed load", minutes: 5 },
  failover: { button: "fail over 8m", done: "failed over", minutes: 8 },
  fix: { button: "write a fix 30m", done: "shipped a fix", minutes: 30 },
} as const;

type Cause = keyof typeof CAUSES;
type Action = keyof typeof ACTIONS;

function replay(cause: Cause, taken: Action[]) {
  let now = PAGE;
  let rate = BROKEN;
  let area = PAGE * BROKEN;
  const steps = [{ from: 0, to: PAGE, rate: BROKEN }];
  const log = [`t+05 page: ${BROKEN}% of requests fail`];
  const surgeOver = () => cause === "surge" && now >= SURGE_END;

  for (const action of taken) {
    const to = now + ACTIONS[action].minutes;
    const until = cause === "surge" ? Math.min(to, SURGE_END) : to;
    area += rate * Math.max(0, until - now);
    steps.push({ from: now, to: Math.max(now, until), rate });
    now = to;
    // A code fix cannot repair a lost region or end a surge.
    const cures =
      action === CAUSES[cause].cure ||
      (action === "fix" && (cause === "release" || cause === "flag"));
    let result = "no change";
    if (action === "diagnose") result = "cause known";
    else if (action === "shed" && cause === "surge") {
      rate = SHED;
      result = `${SHED}% refused`;
    } else if (cures) {
      rate = 0;
      result = "errors stop";
    }
    if (surgeOver()) rate = 0;
    log.push(
      `t+${String(now).padStart(2, "0")} ${ACTIONS[action].done}: ${result}`,
    );
  }

  const shedding = rate === SHED;
  // While shedding, the harm up to the end of the surge is already decided.
  const total =
    (area + (shedding ? SHED * Math.max(0, SURGE_END - now) : 0)) / 100;
  if (shedding) steps.push({ from: now, to: SURGE_END, rate });
  else if (rate) steps.push({ from: now, to: now, rate });
  return { now, rate, total, steps, log, mitigated: rate < BROKEN };
}

/** Diagnose first, or roll back first and diagnose only if that did nothing. */
function plan(cause: Cause, rollbackFirst: boolean) {
  const cure = CAUSES[cause].cure;
  const taken: Action[] = rollbackFirst ? ["rollback"] : [];
  if (!rollbackFirst || cure !== "rollback") taken.push("diagnose", cure);
  return replay(cause, taken).total;
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: end; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .controls label { display: grid; gap: 0.2rem; flex-basis: 100%; max-width: 20rem; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 0; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  svg { display: block; width: 100%; max-width: 32rem; height: auto; shape-rendering: crispEdges; }
  .axis { stroke: var(--border-strong); }
  .harm { fill: var(--series-2); }
  .now { stroke: var(--text); stroke-dasharray: 3 3; }
  text { fill: var(--text-2); font: 10px var(--font-mono); }
  ol { list-style: none; margin: 0.8rem 0; padding: 0; min-height: 10.5em; color: var(--text); white-space: pre; overflow-x: auto; }
  .readout { margin: 0; min-height: 7.5em; color: var(--text); }
  .compare { margin: 0.6rem 0 0; min-height: 4.5em; border-top: 1px solid var(--border); padding-top: 0.6rem; }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>what really broke <select>${Object.entries(CAUSES)
      .map(([key, value]) => `<option value="${key}">${value.label}</option>`)
      .join("")}</select></label>
    ${Object.entries(ACTIONS)
      .map(
        ([key, value]) =>
          `<button type="button" data-action="${key}">${value.button}</button>`,
      )
      .join("")}
    <button type="button" data-action="reset">reset</button>
  </div>
  <svg viewBox="0 0 320 96" role="img"></svg>
  <ol aria-label="Incident log"></ol>
  <p class="readout" role="status"></p>
  <p class="compare"></p>`;

const x = (minute: number) => 28 + (minute / SPAN) * 284;
const y = (rate: number) => 76 - (rate / BROKEN) * 60;

class IncidentTimeline extends HTMLElement {
  declare cause: Cause;
  declare taken: Action[];
  declare root: ShadowRoot;

  connectedCallback() {
    if (this.shadowRoot) return;
    this.root = this.attachShadow({ mode: "open" });
    this.root.adoptedStyleSheets = [styles];
    this.root.innerHTML = TEMPLATE;
    const asked = this.getAttribute("cause") ?? "";
    this.cause = Object.hasOwn(CAUSES, asked) ? (asked as Cause) : "release";
    this.taken = [];
    const select = this.root.querySelector("select")!;
    select.value = this.cause;
    select.addEventListener("change", () => {
      this.cause = select.value as Cause;
      this.taken = [];
      this.render();
    });
    this.root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      if (button.dataset.action === "reset") this.taken = [];
      else this.taken.push(button.dataset.action as Action);
      this.render();
    });
    this.render();
  }

  render() {
    const { now, rate, total, steps, log, mitigated } = replay(
      this.cause,
      this.taken,
    );
    const over = rate === 0 || (mitigated && this.cause === "surge");
    const bars = steps
      .map(
        step =>
          `<rect class="harm" x="${x(step.from)}" y="${y(step.rate)}" width="${x(step.to) - x(step.from)}" height="${76 - y(step.rate)}"/>`,
      )
      .join("");
    const ticks = [0, 20, 40, 60, 80]
      .map(
        minute =>
          `<text x="${x(minute)}" y="88" text-anchor="middle">${minute}</text>`,
      )
      .join("");
    const svg = this.root.querySelector("svg")!;
    svg.setAttribute(
      "aria-label",
      `Share of requests failing over ${now} minutes. The shaded area is the user harm.`,
    );
    svg.innerHTML = `${bars}<path class="axis" d="M28 10V76H312" fill="none"/><line class="now" x1="${x(now)}" x2="${x(now)}" y1="10" y2="76"/><text x="24" y="19" text-anchor="end">${BROKEN}%</text>${ticks}<text x="312" y="8" text-anchor="end">minutes →</text>`;

    this.root.querySelector("ol")!.innerHTML = log
      .map(line => `<li>${line}</li>`)
      .join("");

    let state = `Users are still failing at minute ${now}. Harm so far: ${total.toFixed(1)} full-outage minutes.`;
    if (!this.taken.length) state += " You are on call. Choose an action.";
    else if (rate === 0)
      // A surge ends by itself, possibly while the last action is still running.
      state = `Errors stopped by minute ${this.cause === "surge" ? Math.min(now, SURGE_END) : now}. User harm: ${total.toFixed(1)} full-outage minutes.`;
    else if (over)
      state = `Load is shed. ${SHED}% of requests are refused until the surge ends at minute ${SURGE_END}. Total harm will be ${total.toFixed(1)} full-outage minutes.`;
    this.root.querySelector(".readout")!.textContent = state;
    this.root.querySelector(".compare")!.textContent =
      `Same cause, scripted: diagnose first costs ${plan(this.cause, false).toFixed(1)}. Roll back first costs ${plan(this.cause, true).toFixed(1)}.`;

    for (const button of this.root.querySelectorAll("button")) {
      const action = button.dataset.action!;
      const blocked =
        action === "reset"
          ? this.taken.length === 0
          : over ||
            this.taken.includes(action as Action) ||
            (action === "fix" && !this.taken.includes("diagnose"));
      button.setAttribute("aria-disabled", String(blocked));
    }
  }
}

customElements.define("gr-incident-timeline", IncidentTimeline);
