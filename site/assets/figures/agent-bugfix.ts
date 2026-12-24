/**
 * <gr-agent-bugfix> — a scripted bug fix by a toy coding agent. Step through it
 * and watch the files read, the edits, the test runs, and the context grow.
 * Turn off the test runner and the agent reports a fix that breaks refunds.
 * All sizes are invented; scripts/experiments/coding-agents.ts repeats them.
 *
 * Authoring contract: docs/figures.md.
 */
const START = 4_000;
const SCALE = 24_000;

type Step = {
  label: string;
  /** Tokens added with ranged reads, and with whole files. */
  tokens: [number, number];
  needsRun?: boolean;
  read?: string;
  edit?: string;
  test?: string;
  says: string;
};

const STEPS: Step[] = [
  {
    label: "search for “coupon”",
    tokens: [300, 300],
    says: "The search returns 12 matching lines, mostly in pricing.ts.",
  },
  {
    label: "read pricing.ts",
    tokens: [900, 6_000],
    read: "pricing.ts",
    says: "applyCoupon runs after tax, so the discount also cuts the tax.",
  },
  {
    label: "read pricing.test.ts",
    tokens: [700, 4_000],
    read: "pricing.test.ts",
    says: "No test combines a coupon with tax.",
  },
  {
    label: "write a failing test",
    tokens: [400, 400],
    needsRun: true,
    edit: "pricing.test.ts",
    says: "A new test states the expected total.",
  },
  {
    label: "run tests",
    tokens: [600, 600],
    needsRun: true,
    test: "41 pass, 1 fails (the new test)",
    says: "The test fails, so it does reproduce the bug.",
  },
  {
    label: "edit pricing.ts",
    tokens: [300, 300],
    edit: "pricing.ts",
    says: "The edit moves the coupon before tax.",
  },
  {
    label: "run tests",
    tokens: [800, 800],
    needsRun: true,
    test: "41 pass, 1 fails (a refund test)",
    says: "The fix broke refunds, which rebuild the old order of steps.",
  },
  {
    label: "read refund.ts",
    tokens: [500, 3_000],
    needsRun: true,
    read: "refund.ts",
    says: "The failure message names refund.ts.",
  },
  {
    label: "edit refund.ts",
    tokens: [300, 300],
    needsRun: true,
    edit: "refund.ts",
    says: "Refunds now use the same order.",
  },
  {
    label: "run tests",
    tokens: [200, 200],
    needsRun: true,
    test: "42 pass",
    says: "All tests pass.",
  },
  { label: "report to you", tokens: [200, 200], says: "" },
];

const format = (value: number) => value.toLocaleString("en-US");

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  .bar { height: 1rem; border: 1px solid var(--border-strong); }
  .bar span { display: block; height: 100%; background: var(--series-1); }
  .meter { margin: 0.35rem 0 1rem; min-height: 3em; font-variant-numeric: tabular-nums; }
  .stage { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.5rem; }
  ol { margin: 0; padding: 0; list-style: none; }
  li { display: grid; grid-template-columns: 4em minmax(0, 1fr); gap: 0.5rem; min-height: 1.5em; color: var(--muted); }
  li.done { color: var(--text-2); }
  li.now { color: var(--text); font-weight: 600; }
  li.skipped span:last-child { text-decoration: line-through; }
  dt { color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; }
  dd { margin: 0 0 0.75rem; min-height: 4.5em; color: var(--text); }
  dd.one { min-height: 3em; }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-move="1">next step</button>
    <button type="button" data-move="-1">back</button>
    <button type="button" data-move="0">restart</button>
    <label><input type="checkbox" checked> agent can run tests</label>
    <label>reads <select><option value="0">line ranges</option><option value="1">whole files</option></select></label>
  </div>
  <p class="readout" role="status"></p>
  <div class="bar" aria-hidden="true"><span></span></div>
  <p class="meter"></p>
  <div class="stage">
    <ol aria-label="Steps"></ol>
    <dl>
      <dt>files read</dt><dd data-part="read"></dd>
      <dt>files edited</dt><dd data-part="edit"></dd>
      <dt>last test run</dt><dd class="one" data-part="test"></dd>
    </dl>
  </div>`;

class AgentBugfix extends HTMLElement {
  /** Number of steps taken, counted over the steps this setup can run. */
  declare at: number;
  declare canRun: boolean;
  declare size: 0 | 1;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.at = 0;
    this.canRun = true;
    this.size = 0;
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const move = Number(button.dataset.move);
      this.at = move === 0 ? 0 : this.at + move;
      this.render();
    });
    root.addEventListener("change", event => {
      const target = event.target as HTMLInputElement | HTMLSelectElement;
      if (target instanceof HTMLSelectElement) {
        this.size = target.value === "1" ? 1 : 0;
      } else {
        this.canRun = target.checked;
        this.at = 0;
      }
      this.render();
    });
  }

  render() {
    const root = this.shadowRoot!;
    const plan = STEPS.filter(step => this.canRun || !step.needsRun);
    const taken = plan.slice(0, this.at);
    const current = taken.at(-1);
    let context = START;
    let sent = 0;
    for (const step of taken) {
      sent += context;
      context += step.tokens[this.size];
    }

    let message = "The request: fix the checkout total for coupons with tax.";
    if (current) {
      const report = this.canRun
        ? "The agent reports a fix, with 42 passing tests as evidence."
        : "The agent reports “fixed”. Nothing ran, and refunds are now wrong.";
      message = `Step ${this.at} of ${plan.length}, ${current.label}. ${current.says || report}`;
    }
    root.querySelector(".readout")!.textContent = message;
    root.querySelector<HTMLElement>(".bar span")!.style.width =
      `${(context / SCALE) * 100}%`;
    root.querySelector(".meter")!.textContent =
      `Context now: ${format(context)} tokens. Input sent over ${taken.length} model ${taken.length === 1 ? "call" : "calls"}: ${format(sent)} tokens.`;

    root.querySelector("ol")!.innerHTML = STEPS.map(step => {
      const index = plan.indexOf(step);
      let state = "next";
      if (index < 0) state = "skipped";
      else if (index < this.at - 1) state = "done";
      else if (index === this.at - 1) state = "now";
      const word = { next: "", skipped: "skip", done: "done", now: "> now" };
      return `<li class="${state}"><span>${word[state as keyof typeof word]}</span><span>${step.label}</span></li>`;
    }).join("");

    const list = (key: "read" | "edit") =>
      taken.flatMap(step => step[key] ?? []).join(", ") || "none yet";
    const part = (name: string) => root.querySelector(`[data-part="${name}"]`)!;
    part("read").textContent = list("read");
    part("edit").textContent = list("edit");
    part("test").textContent = this.canRun
      ? (taken.findLast(step => step.test)?.test ?? "not run yet")
      : "no test runner";

    const [next, back, restart] = root.querySelectorAll("button");
    next.setAttribute("aria-disabled", String(this.at >= plan.length));
    back.setAttribute("aria-disabled", String(this.at === 0));
    restart.setAttribute("aria-disabled", String(this.at === 0));
  }
}

customElements.define("gr-agent-bugfix", AgentBugfix);
