/**
 * <gr-error-budget-burn> — thirty days of an error budget under a chosen SLO.
 * Add incidents and pick an alert rule; the figure draws the budget spent,
 * marks when the rule pages or opens a ticket, and lists each incident's cost.
 * Every minute is simulated from fixed incidents, so it is deterministic. Rules
 * follow the SRE Workbook, "Alerting on SLOs"; numbers match
 * scripts/experiments/slos-and-error-budgets.ts. Contract: docs/figures.md.
 */
const DAY = 1440;
const SPAN = 30 * DAY;
const SLOS = ["99", "99.5", "99.9", "99.95"];

/** A stretch of minutes with a given error ratio. */
type Burst = { start: number; length: number; rate: number };
type Alert = { at: number; kind: "page" | "ticket"; event?: Burst };
type Rule = {
  name: string;
  test: (
    rate: (window: number) => number,
    e: number,
  ) => { page: boolean; ticket: boolean };
};
const BLIPS = [2.5, 4, 9.5, 14, 24, 27.5].map(day => ({
  start: day * DAY,
  length: 5,
  rate: 0.03,
}));
const INCIDENTS = (
  [
    ["A", "20-min outage", 6, 20, 1],
    ["B", "2 h at 5%", 11, 120, 0.05],
    ["C", "3-day 0.2% leak", 17, 3 * DAY, 0.002],
  ] as const
).map(([id, name, day, length, rate]) => ({
  id,
  name: `${id} · ${name}`,
  start: day * DAY,
  length,
  rate,
}));
const RULES: Record<string, Rule> = {
  static: {
    name: "static: 5-min errors > 1%",
    test: rate => ({ page: rate(5) > 0.01, ticket: false }),
  },
  single: {
    name: "burn rate 36× over 1 h",
    test: (rate, e) => ({ page: rate(60) > 36 * e, ticket: false }),
  },
  multi: {
    name: "multiwindow, multi-burn-rate",
    test: (rate, e) => ({
      page:
        (rate(60) > 14.4 * e && rate(5) > 14.4 * e) ||
        (rate(360) > 6 * e && rate(30) > 6 * e),
      ticket: rate(3 * DAY) > e && rate(360) > e,
    }),
  },
};

function simulate(slo: string, active: Set<string>, rule: string) {
  const budget = 1 - Number(slo) / 100;
  const events = [
    ...BLIPS,
    ...INCIDENTS.filter(incident => active.has(incident.id)),
  ].toSorted((a, b) => a.start - b.start);
  const sum = new Float64Array(SPAN + 1);
  const errors = new Float64Array(SPAN);
  for (const event of events) {
    for (let m = event.start; m < event.start + event.length; m++) {
      errors[m] += event.rate;
    }
  }
  for (let m = 0; m < SPAN; m++) sum[m + 1] = sum[m] + errors[m];
  const alerts: Alert[] = [];
  let paging = false;
  let ticketing = false;
  let lastPage = -Infinity;
  for (let t = 0; t < SPAN; t++) {
    const rate = (w: number) => (sum[t + 1] - sum[Math.max(0, t + 1 - w)]) / w;
    const { page, ticket } = RULES[rule].test(rate, budget);
    if (page && !paging) {
      alerts.push({ at: t, kind: "page" });
      lastPage = t;
    }
    if (ticket && !ticketing && t - lastPage > 3 * DAY) {
      alerts.push({ at: t, kind: "ticket" });
    }
    paging = page;
    ticketing = ticket;
  }
  const allowed = budget * SPAN;
  for (const alert of alerts) {
    alert.event = events.findLast(event => event.start <= alert.at);
  }
  const exhausted = sum.findIndex(value => value >= allowed);
  return { sum, allowed, alerts, exhausted };
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
function duration(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  if (minutes < DAY) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${Math.floor(minutes / DAY)} d ${Math.floor((minutes % DAY) / 60)} h`;
}
const left = (minute: number) => `${((minute / SPAN) * 100).toFixed(3)}%`;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); gap: 0.6rem 1.25rem; align-items: end; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.2rem; }
  label select { width: 100%; }
  label.check { display: flex; gap: 0.45rem; align-items: center; cursor: pointer; white-space: nowrap; }
  input { margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 4.5em; color: var(--text); }
  .plot { position: relative; height: 9rem; background: var(--chart-cell); }
  svg { display: block; width: 100%; height: 100%; }
  .limit { stroke: var(--text-2); stroke-width: 1; stroke-dasharray: 4 3; vector-effect: non-scaling-stroke; }
  .spent { fill: none; stroke: var(--series-1); stroke-width: 2; vector-effect: non-scaling-stroke; }
  .ylabel { position: absolute; left: 0.4rem; color: var(--muted); }
  .lane { margin-top: 0.7rem; }
  .lane > span { display: block; color: var(--text); }
  .track { position: relative; height: 18px; margin-top: 0.3rem; background: var(--chart-cell); }
  .ev { position: absolute; top: 3px; bottom: 3px; min-width: 3px; background: var(--series-2); }
  .ev--blip { top: 6px; bottom: 6px; background: var(--text-2); }
  .tag { position: absolute; top: 0; line-height: 18px; color: var(--text); }
  .alert { position: absolute; top: 4px; width: 10px; height: 10px; box-sizing: border-box; margin-left: -5px; }
  .alert--page { background: var(--critical); }
  .alert--ticket { border: 2px solid var(--attention); }
  .axis { position: relative; height: 1.5em; margin: 0.3rem 0 0.9rem; color: var(--muted); font-variant-numeric: tabular-nums; }
  .axis span { position: absolute; top: 0; transform: translateX(-50%); white-space: nowrap; }
  .axis span:first-child { transform: none; }
  .axis span:last-child { transform: translateX(-100%); }
  dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 0.6rem 1.5rem; margin: 0; padding-top: 0.8rem; border-top: 1px solid var(--border); font-variant-numeric: tabular-nums; }
  dt { color: var(--text); }
  dd { margin: 0; min-height: 3em; }
  .checks { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 0.4rem 1.25rem; }
  @media (max-width: 34rem) { .readout { min-height: 7.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label><span>SLO</span><select data-id="slo">${SLOS.map(slo => `<option value="${slo}">${slo}%</option>`).join("")}</select></label>
    <label><span>Alert rule</span><select data-id="rule">${Object.entries(RULES)
      .map(([id, rule]) => `<option value="${id}">${rule.name}</option>`)
      .join("")}</select></label>
    <div class="checks">${INCIDENTS.map(
      incident =>
        `<label class="check"><input type="checkbox" data-id="${incident.id}">${incident.name}</label>`,
    ).join("")}</div>
  </div>
  <p class="readout" role="status"></p>
  <div class="plot">
    <svg viewBox="0 0 720 100" preserveAspectRatio="none" role="img"><line class="limit" x1="0" x2="720" y1="50" y2="50"/><polyline class="spent"/></svg>
    <span class="ylabel" style="top: 0.2rem">200%</span>
    <span class="ylabel" style="top: calc(50% - 1.6em)">100% — budget gone</span>
  </div>
  <div class="lane"><span>Errors: blips and incidents</span><div class="track events"></div></div>
  <div class="lane"><span>Alerts: ■ page, □ ticket</span><div class="track alerts"></div></div>
  <div class="axis" aria-hidden="true">${[0, 10, 20, 30]
    .map(day => `<span style="left: ${left(day * DAY)}">day ${day}</span>`)
    .join("")}</div>
  <dl>${["Blips", ...INCIDENTS.map(i => i.name)]
    .map(name => `<div><dt>${name}</dt><dd></dd></div>`)
    .join("")}</dl>`;

class ErrorBudgetBurn extends HTMLElement {
  declare parts: {
    slo: HTMLSelectElement;
    rule: HTMLSelectElement;
    boxes: HTMLInputElement[];
    readout: HTMLElement;
    svg: SVGSVGElement;
    line: SVGPolylineElement;
    events: HTMLElement;
    alerts: HTMLElement;
    facts: HTMLElement[];
  };

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      slo: root.querySelector<HTMLSelectElement>('[data-id="slo"]')!,
      rule: root.querySelector<HTMLSelectElement>('[data-id="rule"]')!,
      boxes: [
        ...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
      ],
      readout: root.querySelector<HTMLElement>(".readout")!,
      svg: root.querySelector("svg")!,
      line: root.querySelector<SVGPolylineElement>(".spent")!,
      events: root.querySelector<HTMLElement>(".events")!,
      alerts: root.querySelector<HTMLElement>(".alerts")!,
      facts: [...root.querySelectorAll("dd")],
    };
    const { slo, rule, boxes } = this.parts;
    slo.value = SLOS.find(v => v === this.getAttribute("slo")) ?? "99.9";
    rule.value =
      (this.getAttribute("rule") as string) in RULES
        ? this.getAttribute("rule")!
        : "static";
    for (const box of boxes) box.checked = true;
    this.render("All three incidents are in. Change the rule or the SLO.");

    root.addEventListener("change", event => {
      const id = (event.target as HTMLElement).dataset.id;
      const incident = INCIDENTS.find(item => item.id === id);
      const lead = incident
        ? `${(event.target as HTMLInputElement).checked ? "Added" : "Removed"} incident ${incident.name}.`
        : id === "slo"
          ? `SLO set to ${slo.value}%.`
          : `Rule set to ${RULES[rule.value].name}.`;
      this.render(lead);
    });
  }

  render(lead: string) {
    const { slo, rule, boxes, readout, svg, line, events, alerts, facts } =
      this.parts;
    const active = new Set(
      boxes.filter(box => box.checked).map(box => box.dataset.id!),
    );
    const run = simulate(slo.value, active, rule.value);
    const points = Array.from({ length: 721 }, (_, hour) => {
      const share = Math.min(2, run.sum[hour * 60] / run.allowed);
      return `${hour},${(100 - share * 50).toFixed(2)}`;
    });
    line.setAttribute("points", points.join(" "));
    const spent = run.sum[SPAN] / run.allowed;
    svg.setAttribute("aria-label", `Error budget spent: ${pct(spent)}.`);

    events.innerHTML = [
      ...BLIPS.map(
        blip =>
          `<span class="ev ev--blip" style="left: ${left(blip.start)}"></span>`,
      ),
      ...INCIDENTS.filter(i => active.has(i.id)).map(
        i =>
          `<span class="ev" style="left: ${left(i.start)}; width: ${left(i.length)}"></span><span class="tag" style="left: calc(${left(i.start + i.length)} + 4px)">${i.id}</span>`,
      ),
    ].join("");
    alerts.innerHTML = run.alerts
      .map(
        alert =>
          `<span class="alert alert--${alert.kind}" style="left: ${left(alert.at)}"></span>`,
      )
      .join("");

    const pages = run.alerts.filter(alert => alert.kind === "page");
    const tickets = run.alerts.length - pages.length;
    const noise = pages.filter(alert => BLIPS.includes(alert.event!)).length;
    const blipCost = BLIPS.length * 5 * 0.03;
    facts[0].textContent = `6 × 5 min at 3% errors. Cost ${pct(blipCost / run.allowed)}. ${noise ? `${noise} needless page${noise > 1 ? "s" : ""}.` : "No alert."}`;
    INCIDENTS.forEach((incident, i) => {
      if (!active.has(incident.id)) {
        facts[i + 1].textContent = "Not in the window.";
        return;
      }
      const cost = pct((incident.rate * incident.length) / run.allowed);
      const caught = run.alerts.find(alert => alert.event === incident);
      facts[i + 1].textContent = caught
        ? `Cost ${cost}. ${caught.kind === "page" ? "Paged" : "Ticket"} after ${duration(caught.at - incident.start + 1)}.`
        : `Cost ${cost}. Never alerted.`;
    });

    const end =
      run.exhausted > 0
        ? `budget gone on day ${(run.exhausted / DAY).toFixed(1)}: freeze launches`
        : `${pct(1 - spent)} of the budget left`;
    readout.textContent = `${lead} ${pages.length} page${pages.length === 1 ? "" : "s"} (${noise} needless), ${tickets} ticket${tickets === 1 ? "" : "s"}; ${pct(spent)} spent, ${end}.`;
  }
}

customElements.define("gr-error-budget-burn", ErrorBudgetBurn);
