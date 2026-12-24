/**
 * <gr-alert-timeline> — one alert rule over ten minutes, one column per 30
 * seconds. Choose what happens to the server and how the rule is written, and
 * see when it pages and when it goes quiet. A simplified simulation: the rule
 * runs every 30 seconds on the newest sample, and a server that stops
 * answering leaves no sample at once, as under pull collection.
 *
 * Attributes: `scenario` (spike, fault, dies, late).
 */
const STEPS = 20;
const LATE = 4;
const SCENARIOS = {
  spike: "one bad minute",
  fault: "a fault that lasts",
  dies: "fault, then server dies",
  late: "samples 2 minutes late",
};
type Scenario = keyof typeof SCENARIOS;
type Value = "ok" | "high" | "none";

const truth = (scenario: Scenario, step: number): Value => {
  if (scenario === "dies" && step >= 10) return "none";
  const end = scenario === "spike" ? 6 : STEPS;
  return step >= 4 && step < end ? "high" : "ok";
};

const minute = (step: number) =>
  `${Math.floor(step / 2)}:${step % 2 ? "30" : "00"}`;

function run(scenario: Scenario, forSteps: number, keepSteps: number) {
  let since = -1;
  let lastHigh = -1;
  let firing = false;
  let empty = -1;
  return Array.from({ length: STEPS }, (_, step) => {
    const seen =
      scenario === "late"
        ? truth(scenario, step - LATE)
        : truth(scenario, step);
    if (seen === "high") {
      if (since < 0) since = step;
      lastHigh = step;
      firing ||= step - since >= forSteps;
    } else if (!firing || step - lastHigh > keepSteps) {
      since = -1;
      firing = false;
    }
    empty = seen === "none" ? (empty < 0 ? step : empty) : -1;
    return {
      server: truth(scenario, step),
      seen,
      alert: firing ? "firing" : since >= 0 ? "pending" : "quiet",
      noData: empty >= 0 && step - empty >= forSteps,
    };
  });
}

const VALUE_MARK = { ok: "·", high: "▲", none: "✕" };
const ALERT_MARK = { quiet: "·", pending: "p", firing: "F" };

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .row { display: grid; grid-template-columns: 5.5rem repeat(${STEPS}, minmax(0, 1fr)); align-items: center; margin-bottom: 2px; }
  .row b { font-weight: 500; }
  .row span { text-align: center; border: 1px solid var(--border); min-height: 1.6rem; line-height: 1.5rem; color: var(--text); overflow: hidden; }
  .row span.on { border-color: var(--text); background: var(--surface-2); font-weight: 700; }
  .axis span { border: 0; grid-column: span 4; text-align: left; color: var(--muted); }
  .readout { margin: 0.9rem 0 0; min-height: 7.5em; color: var(--text); }
  @media (max-width: 34rem) { .row { grid-template-columns: 4rem repeat(${STEPS}, minmax(0, 1fr)); font-size: 0.65rem; } label { max-width: 100%; } }
  @media print { .controls { display: none; } }
`);

const row = (name: string, key: string) =>
  `<div class="row" data-row="${key}"><b>${name}</b>${"<span></span>".repeat(STEPS)}</div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>what happens <select name="scenario">${Object.entries(SCENARIOS)
      .map(([value, text]) => `<option value="${value}">${text}</option>`)
      .join("")}</select></label>
    <label>wait before firing <select name="for">
      <option value="0">0 min</option><option value="2" selected>1 min</option><option value="4">2 min</option>
    </select></label>
    <label>keep firing <select name="keep">
      <option value="0">0 min</option><option value="10">5 min</option>
    </select></label>
    <label><input type="checkbox" name="nodata"> add a "no data" rule</label>
  </div>
  <div role="img">
    ${row("server", "server")}
    ${row("rule sees", "seen")}
    ${row("alert", "alert")}
    ${row("no data", "noData")}
    <div class="row axis" aria-hidden="true"><b>minute</b><span>0</span><span>2</span><span>4</span><span>6</span><span>8</span></div>
  </div>
  <p class="readout" role="status"></p>`;

class AlertTimeline extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const asked = this.getAttribute("scenario") ?? "";
    root.querySelector<HTMLSelectElement>('[name="scenario"]')!.value =
      Object.hasOwn(SCENARIOS, asked) ? asked : "dies";
    root.addEventListener("change", () => this.render());
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const select = (name: string) =>
      root.querySelector<HTMLSelectElement>(`[name="${name}"]`)!.value;
    const scenario = select("scenario") as Scenario;
    const useNoData = root.querySelector("input")!.checked;
    const steps = run(scenario, Number(select("for")), Number(select("keep")));

    for (const line of root.querySelectorAll<HTMLElement>("[data-row]")) {
      const key = line.dataset.row as keyof (typeof steps)[number];
      line.querySelectorAll("span").forEach((cell, i) => {
        const step = steps[i];
        let mark: string;
        let on: boolean;
        if (key === "alert") {
          mark = ALERT_MARK[step.alert as keyof typeof ALERT_MARK];
          on = step.alert === "firing";
        } else if (key === "noData") {
          on = useNoData && step.noData;
          mark = useNoData ? (on ? "F" : "·") : "";
        } else {
          const value = step[key] as Value;
          mark = VALUE_MARK[value];
          on = value !== "ok";
        }
        cell.textContent = mark;
        cell.classList.toggle("on", on);
      });
    }

    const first = steps.findIndex(step => step.alert === "firing");
    const end = steps.findIndex(
      (step, i) => i > first && step.alert !== "firing",
    );
    let text =
      first < 0
        ? "The threshold alert never fires, so nobody is paged."
        : `The threshold alert pages at ${minute(first)}${
            end < 0
              ? " and is still firing at the end."
              : ` and resolves at ${minute(end)}.`
          }`;
    if (scenario === "dies" && end >= 0) {
      text += " The server is still dead, so this resolve is false.";
    }
    const silent = steps.findIndex(step => step.noData);
    if (useNoData && silent >= 0) {
      text += ` The "no data" rule pages at ${minute(silent)}.`;
    }
    root.querySelector(".readout")!.textContent = text;
    root
      .querySelector('[role="img"]')!
      .setAttribute("aria-label", `Ten-minute alert timeline. ${text}`);
  }
}

customElements.define("gr-alert-timeline", AlertTimeline);
