/**
 * Reproducible numbers for
 * `content/system-design/operations/slos-and-error-budgets.md` and its figure,
 * `site/assets/figures/error-budget-burn.ts`.
 *
 * Run: `node scripts/experiments/slos-and-error-budgets.ts`
 *
 * 1. The nines: allowed full-outage minutes per 30 days for each SLO.
 * 2. Burn rates: the error-rate threshold and budget share behind each rule of
 *    the SRE Workbook's multiwindow, multi-burn-rate alert, at a 99.9% SLO.
 * 3. The figure's simulation: one 30-day window, minute by minute, with six
 *    short blips and three incidents, under three alert rules and four SLOs —
 *    what each incident costs and when each rule pages or opens a ticket.
 * 4. The worked example: an order API's budget in requests, and the
 *    availability left for its own code once its critical dependencies are
 *    counted.
 *
 * Deterministic: fixed incidents, no randomness. The simulation is the same
 * as the figure module's.
 */
const DAY = 1440;
const SPAN = 30 * DAY;
const BLIPS = [2.5, 4, 9.5, 14, 24, 27.5].map(day => ({
  name: "blip",
  start: day * DAY,
  length: 5,
  rate: 0.03,
}));
const INCIDENTS = [
  { name: "A 20-min outage", start: 6 * DAY, length: 20, rate: 1 },
  { name: "B 2 h at 5%", start: 11 * DAY, length: 120, rate: 0.05 },
  { name: "C 3-day 0.2% leak", start: 17 * DAY, length: 3 * DAY, rate: 0.002 },
];
type Incident = { name: string; start: number; length: number; rate: number };
type Rate = (minutes: number) => number;
type Rule = (rate: Rate, e: number) => { page: boolean; ticket: boolean };
type Alert = { at: number; kind: "page" | "ticket"; event?: Incident };

const RULES: Record<string, Rule> = {
  static: rate => ({ page: rate(5) > 0.01, ticket: false }),
  single: (rate, e) => ({ page: rate(60) > 36 * e, ticket: false }),
  multi: (rate, e) => ({
    page:
      (rate(60) > 14.4 * e && rate(5) > 14.4 * e) ||
      (rate(360) > 6 * e && rate(30) > 6 * e),
    ticket: rate(3 * DAY) > e && rate(360) > e,
  }),
};

function simulate(slo: number, rule: string) {
  const budget = 1 - slo / 100;
  const events = [...BLIPS, ...INCIDENTS].toSorted((a, b) => a.start - b.start);
  const errors = new Float64Array(SPAN);
  for (const event of events) {
    for (let m = event.start; m < event.start + event.length; m++) {
      errors[m] += event.rate;
    }
  }
  const sum = new Float64Array(SPAN + 1);
  for (let m = 0; m < SPAN; m++) sum[m + 1] = sum[m] + errors[m];
  const alerts: Alert[] = [];
  let paging = false;
  let ticketing = false;
  let lastPage = -Infinity;
  for (let t = 0; t < SPAN; t++) {
    const rate = (w: number) => (sum[t + 1] - sum[Math.max(0, t + 1 - w)]) / w;
    const { page, ticket } = RULES[rule](rate, budget);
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
  for (const alert of alerts) {
    alert.event = events.findLast(event => event.start <= alert.at);
  }
  const allowed = budget * SPAN;
  return {
    allowed,
    alerts,
    spent: sum[SPAN] / allowed,
    exhausted: sum.findIndex(value => value >= allowed),
  };
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
function duration(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  if (minutes < DAY) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${Math.floor(minutes / DAY)} d ${Math.floor((minutes % DAY) / 60)} h`;
}

console.log("1. Allowed full-outage time per 30 days");
for (const slo of [99, 99.5, 99.9, 99.95, 99.99]) {
  const minutes = (1 - slo / 100) * SPAN;
  console.log(
    `${slo}%\t${minutes.toFixed(2)} min\t(${(minutes / 60).toFixed(2)} h)`,
  );
}

console.log("\n2. Burn-rate rules at a 99.9% SLO over 30 days");
const window = 30 * 24;
for (const [burn, hours] of [
  [14.4, 1],
  [6, 6],
  [1, 72],
  [36, 1],
]) {
  console.log(
    `burn ${burn}x over ${hours} h\terror rate > ${(burn * 0.1).toFixed(2)}%\tbudget spent ${pct((burn * hours) / window)}\tbudget gone in ${(window / burn / 24).toFixed(2)} days`,
  );
}

console.log("\n3. Figure: incident costs (share of the 30-day budget)");
for (const slo of [99, 99.5, 99.9, 99.95]) {
  const allowed = (1 - slo / 100) * SPAN;
  const blips = BLIPS.reduce((total, b) => total + b.rate * b.length, 0);
  const costs = INCIDENTS.map(
    i => `${i.name} ${pct((i.rate * i.length) / allowed)}`,
  );
  console.log(`${slo}%\tblips ${pct(blips / allowed)}\t${costs.join("\t")}`);
}
console.log("\n3. Figure: alerts with all incidents in the window");
for (const slo of [99, 99.5, 99.9, 99.95]) {
  for (const rule of Object.keys(RULES)) {
    const run = simulate(slo, rule);
    const pages = run.alerts.filter(a => a.kind === "page");
    const noise = pages.filter(a => a.event!.name === "blip").length;
    const caught = INCIDENTS.map(incident => {
      const alert = run.alerts.find(a => a.event === incident);
      return alert
        ? `${incident.name[0]}: ${alert.kind} after ${duration(alert.at - incident.start + 1)}`
        : `${incident.name[0]}: never`;
    });
    const end =
      run.exhausted > 0
        ? `gone on day ${(run.exhausted / DAY).toFixed(1)}`
        : "";
    console.log(
      `${slo}% ${rule}\tpages ${pages.length} (${noise} needless), tickets ${run.alerts.length - pages.length}\t${caught.join("; ")}\tspent ${pct(run.spent)} ${end}`,
    );
  }
}

console.log("\n4. Worked example: an order API");
const perSecond = 60;
const requests = perSecond * 86400 * 30;
console.log(`requests per 30 days\t${requests.toLocaleString("en-US")}`);
console.log(
  `budget at 99.9%\t${Math.round(requests * 0.001).toLocaleString("en-US")} failed requests`,
);
const database = 0.9995;
const payments = 0.999;
console.log(
  `database x payments, own code perfect\t${(database * payments * 100).toFixed(3)}%`,
);
console.log(
  `own code may be, with payments made non-critical\t${((0.999 / database) * 100).toFixed(3)}%`,
);
console.log(
  `minutes of own downtime per 30 days at that level\t${((1 - 0.999 / database) * SPAN).toFixed(1)}`,
);
