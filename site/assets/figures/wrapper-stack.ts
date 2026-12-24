/**
 * <gr-wrapper-stack> — three decorators (log, cache, retry) around one service
 * call. Pick the order of the layers and whether the cache keeps errors, then
 * read what the service receives, what the log records, and what callers get.
 * The requests and the service's failures are fixed, so the output is
 * deterministic. Authoring contract: docs/figures.md.
 */
type Layer = "log" | "cache" | "retry";
type Rate = (currency: string) => string;

const ORDERS: Layer[][] = [
  ["log", "cache", "retry"],
  ["cache", "log", "retry"],
  ["cache", "retry", "log"],
  ["log", "retry", "cache"],
  ["retry", "log", "cache"],
  ["retry", "cache", "log"],
];
const REQUESTS = ["USD", "USD", "EUR"];
const FAILING_CALLS = new Set([1, 3]);
const ATTEMPTS = 3;
/** The most rows any choice produces, so the lists never change height. */
const CALL_ROWS = 4;
const LOG_ROWS = 7;

function run(order: Layer[], keepErrors: boolean) {
  const calls: string[] = [];
  const log: string[] = [];
  const service: Rate = currency => {
    const failed = FAILING_CALLS.has(calls.length + 1);
    calls.push(`${currency} → ${failed ? "error" : "rate"}`);
    if (failed) throw new Error("service error");
    return "rate";
  };
  const wrap: Record<Layer, (next: Rate) => Rate> = {
    log: next => currency => {
      try {
        const value = next(currency);
        log.push(`${currency} ok`);
        return value;
      } catch (error) {
        log.push(`${currency} error`);
        throw error;
      }
    },
    cache: next => {
      const stored = new Map<string, string | Error>();
      return currency => {
        let value = stored.get(currency);
        if (value === undefined) {
          try {
            value = next(currency);
          } catch (error) {
            if (keepErrors) stored.set(currency, error as Error);
            throw error;
          }
          stored.set(currency, value);
        }
        if (value instanceof Error) throw value;
        return value;
      };
    },
    retry: next => currency => {
      for (let attempt = 1; ; attempt++) {
        try {
          return next(currency);
        } catch (error) {
          if (attempt === ATTEMPTS) throw error;
        }
      }
    },
  };
  const rate = order.reduceRight((next, layer) => wrap[layer](next), service);
  const answers = REQUESTS.map(currency => {
    try {
      rate(currency);
      return `${currency} → rate`;
    } catch {
      return `${currency} → error`;
    }
  });
  return { calls, log, answers };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 1rem; min-height: 6em; color: var(--text); }
  .stage { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; }
  h4 { margin: 0 0 0.35rem; font: 600 0.75rem var(--font-mono); color: var(--text); }
  ol { list-style: none; margin: 0; padding: 0; }
  li { white-space: nowrap; min-height: 1.5em; }
  .stack li { border: 1px solid var(--border-strong); padding: 0.2rem 0.5rem; margin-bottom: -1px; color: var(--text); }
  .stack li.edge { border-style: dashed; color: var(--text-2); }
  .stack, .answers, .calls { margin-bottom: 1rem; }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls">
    <label>Order <select>${ORDERS.map(
      (order, i) => `<option value="${i}">${order.join(" → ")}</option>`,
    ).join("")}</select></label>
    <label><input type="checkbox"> Cache keeps errors</label>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <div>
      <h4>The stack</h4>
      <ol class="stack"></ol>
      <h4>Callers get</h4>
      <ol class="answers"></ol>
    </div>
    <div>
      <h4>Service receives</h4>
      <ol class="calls"></ol>
      <h4>Log records</h4>
      <ol class="log"></ol>
    </div>
  </div>`;

const rows = (items: string[], count: number) =>
  Array.from(
    { length: count },
    (_, i) => `<li>${items[i] ? `${i + 1}. ${items[i]}` : ""}</li>`,
  ).join("");

class WrapperStack extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const select = root.querySelector("select")!;
    const box = root.querySelector("input")!;
    const render = () => {
      const order = ORDERS[Number(select.value)]!;
      const { calls, log, answers } = run(order, box.checked);
      const failed = answers.filter(answer => answer.endsWith("error")).length;
      root.querySelector(".stack")!.innerHTML =
        `<li class="edge">caller</li>${order.map(layer => `<li>${layer}</li>`).join("")}<li class="edge">service</li>`;
      root.querySelector(".calls")!.innerHTML = rows(calls, CALL_ROWS);
      root.querySelector(".log")!.innerHTML = rows(log, LOG_ROWS);
      root.querySelector(".answers")!.innerHTML = rows(
        answers,
        REQUESTS.length,
      );
      root.querySelector(".readout")!.textContent =
        `With ${order.join(" → ")}, ${box.checked ? "and errors kept, " : ""}the service receives ${calls.length} ${calls.length === 1 ? "call" : "calls"}, the log holds ${log.length} ${log.length === 1 ? "line" : "lines"}, and ${failed} of ${REQUESTS.length} requests fail.`;
    };
    root.addEventListener("change", render);
    render();
  }
}

customElements.define("gr-wrapper-stack", WrapperStack);
