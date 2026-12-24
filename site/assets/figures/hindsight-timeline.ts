/**
 * <gr-hindsight-timeline> — one invented incident, read twice. The reader
 * judges three decisions, first with only what the decider knew and then with
 * everything learned later. Hidden rows keep their size and say why they are
 * hidden, so nothing moves.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
type Row = { time: string; text: string; seenBy: number[] };

const DECISIONS = [
  {
    row: 3,
    who: "report owner",
    what: "move the report to 14:00",
    short: "move report",
  },
  {
    row: 6,
    who: "on-call engineer",
    what: "roll back the release",
    short: "roll back",
  },
  {
    row: 9,
    who: "on-call engineer",
    what: "restart every instance at once",
    short: "restart all",
  },
];

// Each row lists the decisions whose maker knew it.
const ROWS: Row[] = [
  {
    time: "Earlier",
    text: "At 03:00 the finance report takes 4 minutes and raises no alert.",
    seenBy: [0],
  },
  {
    time: "Earlier",
    text: "Finance asks to have the numbers on the same day.",
    seenBy: [0],
  },
  {
    time: "Earlier",
    text: "A change cuts each checkout instance from 40 database connections to 20.",
    seenBy: [],
  },
  {
    time: "Thu 16:00",
    text: "The report owner moves the report from 03:00 to 14:00.",
    seenBy: [0],
  },
  {
    time: "Fri 13:50",
    text: "A new checkout release ships.",
    seenBy: [1, 2],
  },
  {
    time: "14:06",
    text: "Alert: 8% of checkouts fail, waiting for a database connection.",
    seenBy: [1, 2],
  },
  {
    time: "14:11",
    text: "The engineer rolls back the release.",
    seenBy: [1, 2],
  },
  {
    time: "14:16",
    text: "The rollback finishes. 8% still fail.",
    seenBy: [2],
  },
  {
    time: "14:17",
    text: "The runbook says to restart. A restart fixed this error in March.",
    seenBy: [2],
  },
  {
    time: "14:19",
    text: "The engineer restarts every instance at once.",
    seenBy: [2],
  },
  {
    time: "14:19",
    text: "All instances reconnect together, and 60% of checkouts fail.",
    seenBy: [],
  },
  {
    time: "14:24",
    text: "A database engineer finds the report slowing the database.",
    seenBy: [],
  },
  {
    time: "14:33",
    text: "The report is stopped and checkout recovers.",
    seenBy: [],
  },
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .group { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); box-shadow: inset 0 -3px 0 var(--accent); }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  ol, ul { list-style: none; margin: 0; padding: 0; }
  ol li { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); gap: 0.6rem; padding: 0.25rem 0 0.25rem 0.5rem; border-left: 3px solid transparent; border-bottom: 1px solid var(--border); }
  ol li.decision { border-left-color: var(--accent); background: var(--surface-2); color: var(--text); }
  .time { font-variant-numeric: tabular-nums; }
  .cell { display: grid; }
  .cell > span { grid-area: 1 / 1; }
  .off { visibility: hidden; }
  .why { color: var(--muted); }
  .tag { color: var(--text); font-weight: 600; }
  ul { margin-top: 0.9rem; }
  ul li { min-height: 3em; }
  .readout { margin: 0.9rem 0 0; min-height: 7.5em; color: var(--text); }
  @media (max-width: 34rem) { ol li { grid-template-columns: 4.5rem minmax(0, 1fr); } .readout { min-height: 10.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>decision <select>${DECISIONS.map((d, i) => `<option value="${i}">${i + 1}: ${d.short}</option>`).join("")}</select></label>
    <span class="group" role="group" aria-label="What you can see">
      <button type="button" data-view="0">at the time</button>
      <button type="button" data-view="1">afterwards</button>
    </span>
    <span class="group" role="group" aria-label="Your verdict">
      verdict
      <button type="button" data-verdict="reasonable">reasonable</button>
      <button type="button" data-verdict="mistake">mistake</button>
    </span>
  </div>
  <ol aria-label="Timeline">${ROWS.map(
    row => `<li>
      <span class="cell"><span class="time shown">${row.time}</span><span class="why hidden" aria-hidden="true">--:--</span></span>
      <span class="cell">
        <span class="shown"><span class="tag"></span> ${row.text}</span>
        <span class="why hidden"></span>
        <span class="off" aria-hidden="true">Learned later: ${row.text}</span>
      </span>
    </li>`,
  ).join("")}</ol>
  <ul aria-label="Your verdicts">${DECISIONS.map(() => "<li></li>").join("")}</ul>
  <p class="readout" role="status"></p>`;

class HindsightTimeline extends HTMLElement {
  declare decision: number;
  /** 0 shows what the decider knew, 1 shows everything. */
  declare view: number;
  /** verdicts[decision][view] */
  declare verdicts: string[][];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.decision = 0;
    this.view = 0;
    this.verdicts = DECISIONS.map(() => ["", ""]);
    this.render();

    root.querySelector("select")!.addEventListener("change", event => {
      this.decision = Number((event.target as HTMLSelectElement).value);
      this.view = 0;
      this.render();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      const { view, verdict } = button.dataset;
      if (view) this.view = Number(view);
      if (verdict) this.verdicts[this.decision][this.view] = verdict;
      this.render();
    });
  }

  render() {
    const root = this.shadowRoot!;
    const { row: at, who, what } = DECISIONS[this.decision];

    root.querySelectorAll("ol li").forEach((item, i) => {
      const known = ROWS[i].seenBy.includes(this.decision);
      const shown = known || this.view === 1;
      item.classList.toggle("decision", i === at);
      for (const el of item.querySelectorAll(".shown")) {
        el.classList.toggle("off", !shown);
      }
      for (const el of item.querySelectorAll(".hidden")) {
        el.classList.toggle("off", shown);
      }
      item.querySelectorAll(".hidden")[1].textContent =
        i > at ? "Has not happened yet." : "True, but not known to them.";
      item.querySelector(".tag")!.textContent =
        i === at ? "DECISION." : known ? "" : "Learned later:";
    });

    for (const button of root.querySelectorAll("button")) {
      const { view, verdict } = button.dataset;
      const pressed = view
        ? Number(view) === this.view
        : this.verdicts[this.decision][this.view] === verdict;
      button.setAttribute("aria-pressed", String(pressed));
    }

    root.querySelectorAll("ul li").forEach((item, i) => {
      const [then, later] = this.verdicts[i];
      item.textContent = `Decision ${i + 1}: at the time ${then || "not judged"}, afterwards ${later || "not judged"}.`;
    });

    root.querySelector(".readout")!.textContent = this.message(who, what);
  }

  message(who: string, what: string) {
    const [then, later] = this.verdicts[this.decision];
    if (then && later) {
      return then === later
        ? `You judged it ${then} both times. The decision was to ${what}. Which later fact, known at the time, could have changed it?`
        : `Your verdict moved from ${then} to ${later}. The ${who} did the same thing both times, so only your knowledge changed.`;
    }
    const seen =
      this.view === 0
        ? `You see only what the ${who} knew when choosing to ${what}.`
        : "You see everything, including what was learned later.";
    const judged = this.view === 0 ? then : later;
    const next = judged
      ? ` Your verdict is ${judged}. Now switch to ${this.view === 0 ? "afterwards" : "at the time"}.`
      : " Is it reasonable or a mistake?";
    return seen + next;
  }
}

customElements.define("gr-hindsight-timeline", HindsightTimeline);
