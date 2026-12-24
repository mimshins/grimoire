/**
 * <gr-refactor-steps> — step through a refactoring of one function and run its
 * tests after every step. One step changes behavior. The tests that exist at
 * the start stay green through it; a characterization test at the boundary
 * turns red. The test results are computed by running each version.
 * Authoring contract for interactive figures: docs/figures.md.
 */
type Total = (cents: number, member: boolean) => number;

const discount = (cents: number, member: boolean) =>
  member ? Math.round(cents / 10) : 0;
const fee = (cents: number) => (cents < 5000 ? 500 : 0);
const same: Total = (cents, member) => {
  const due = cents - discount(cents, member);
  return due + fee(due);
};
const slipped: Total = (cents, member) =>
  cents - discount(cents, member) + fee(cents);

const HEAD = `function total(o: Order) {`;
const SUBTOTAL = `function subtotal(o: Order) {
  let sum = 0;
  for (const l of o.lines)
    sum += l.cents * l.qty;
  return sum;
}`;
const DISCOUNT = `function discount(o: Order, c: number) {
  return o.member ? Math.round(c / 10) : 0;
}`;
const SLIPPED_TOTAL = `${HEAD}
  const sum = subtotal(o);
  return sum - discount(o, sum)
    + shipping(sum);
}`;

const STEPS: { name: string; code: string; run: Total }[] = [
  {
    name: "The starting code",
    run: same,
    code: `${HEAD}
  let sum = 0;
  for (const l of o.lines)
    sum += l.cents * l.qty;
  let due = sum;
  if (o.member)
    due -= Math.round(sum / 10);
  if (due < 5000) due += 500;
  return due;
}`,
  },
  {
    name: "Extract subtotal()",
    run: same,
    code: `${SUBTOTAL}
${HEAD}
  const sum = subtotal(o);
  let due = sum;
  if (o.member)
    due -= Math.round(sum / 10);
  if (due < 5000) due += 500;
  return due;
}`,
  },
  {
    name: "Extract discount()",
    run: same,
    code: `${SUBTOTAL}
${DISCOUNT}
${HEAD}
  const sum = subtotal(o);
  let due = sum - discount(o, sum);
  if (due < 5000) due += 500;
  return due;
}`,
  },
  {
    name: "Extract shipping()",
    run: slipped,
    code: `${SUBTOTAL}
${DISCOUNT}
function shipping(c: number) {
  return c < 5000 ? 500 : 0;
}
${SLIPPED_TOTAL}`,
  },
  {
    name: "Name the constants",
    run: slipped,
    code: `${SUBTOTAL}
${DISCOUNT}
const FREE_FROM = 5000, FEE = 500;
function shipping(c: number) {
  return c < FREE_FROM ? FEE : 0;
}
${SLIPPED_TOTAL}`,
  },
];

const TESTS = [
  { who: "guest", cents: 2000, member: false, expect: 2500 },
  { who: "guest", cents: 8000, member: false, expect: 8000 },
  { who: "member", cents: 8000, member: true, expect: 7200 },
  { who: "member", cents: 5400, member: true, expect: 5360 },
];
const ADDED = TESTS.length - 1;
const ROWS = Math.max(...STEPS.map(step => step.code.split("\n").length));

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible, pre:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  .title { margin: 0 0 0.5rem; color: var(--text); font-weight: 600; }
  pre { margin: 0 0 1rem; padding: 0.5rem 0; border: 1px solid var(--border); overflow-x: auto; font: 0.6875rem/1.5 var(--font-mono); color: var(--text); }
  code { display: block; min-width: max-content; min-height: ${ROWS * 1.5}em; font: inherit; }
  .line { display: block; padding-right: 0.5rem; white-space: pre; }
  .line--new { background: var(--surface-2); }
  .mark { display: inline-block; width: 2ch; padding-left: 0.25rem; color: var(--accent); }
  ul { list-style: none; margin: 0 0 1rem; padding: 0; display: grid; gap: 0.35rem; font-variant-numeric: tabular-nums; }
  li { display: grid; grid-template-columns: 4.5rem minmax(0, 1fr); gap: 0.5rem; min-height: 3em; }
  .verdict { font-weight: 600; color: var(--text); border: 1px solid var(--border-strong); text-align: center; align-self: start; }
  li.fail .verdict { border: 2px solid var(--critical); }
  li.pass .verdict { border-color: var(--good); }
  li.off { color: var(--muted); }
  .readout { margin: 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-step="-1">← undo step</button>
    <button type="button" data-step="1">next step →</button>
    <label><input type="checkbox"> add boundary test</label>
  </div>
  <p class="title"></p>
  <pre tabindex="0" aria-label="The code after this step"><code></code></pre>
  <ul aria-label="Test results"></ul>
  <p class="readout" role="status"></p>`;

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

class RefactorSteps extends HTMLElement {
  declare step: number;
  declare boundary: boolean;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.step = 0;
    this.boundary = false;
    this.render();
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.step += Number(button.dataset.step);
      this.render();
    });
    root.addEventListener("change", event => {
      this.boundary = (event.target as HTMLInputElement).checked;
      this.render();
    });
  }

  render() {
    const root = this.shadowRoot!;
    const { name, code, run } = STEPS[this.step];
    const before = new Set(STEPS[Math.max(0, this.step - 1)].code.split("\n"));
    root.querySelector(".title")!.textContent =
      `Step ${this.step} of ${STEPS.length - 1}: ${name}`;
    root.querySelector("code")!.innerHTML = code
      .split("\n")
      .map(line => {
        const fresh = !before.has(line);
        return `<span class="line${fresh ? " line--new" : ""}"><span class="mark">${fresh ? "+" : " "}</span>${escape(line)}</span>`;
      })
      .join("");

    let failed = 0;
    let total = 0;
    root.querySelector("ul")!.innerHTML = TESTS.map((test, i) => {
      const label = `${test.who}, ${test.cents} cents, expects ${test.expect}`;
      if (i === ADDED && !this.boundary) {
        return `<li class="off"><span class="verdict">none</span><span>boundary test not written</span></li>`;
      }
      const got = run(test.cents, test.member);
      const ok = got === test.expect;
      total++;
      if (!ok) failed++;
      return `<li class="${ok ? "pass" : "fail"}"><span class="verdict">${ok ? "PASS" : "FAIL"}</span><span>${label}${ok ? "" : `, got ${got}`}</span></li>`;
    }).join("");

    const changed = run !== same;
    let message = `All ${total} tests pass, and the function still behaves as it did at the start.`;
    if (this.step === 0) {
      message = `All ${total} tests pass on the starting code. Take a step and watch them.`;
    } else if (failed > 0) {
      message = `${failed} of ${total} tests fails. A member with 5400 cents no longer pays shipping, so behavior changed. Undo back to step 2.`;
    } else if (changed) {
      message = `All ${total} tests pass, yet behavior changed: some members no longer pay shipping. No test looks there.`;
    }
    root.querySelector(".readout")!.textContent = message;

    const [undo, next] = root.querySelectorAll("button");
    undo.setAttribute("aria-disabled", String(this.step === 0));
    next.setAttribute("aria-disabled", String(this.step === STEPS.length - 1));
  }
}

customElements.define("gr-refactor-steps", RefactorSteps);
