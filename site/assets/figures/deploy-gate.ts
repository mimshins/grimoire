/**
 * <gr-deploy-gate> — a model of the "can I deploy?" check. Pick a version of one
 * of three applications and deploy it; the gate passes only if the version was
 * verified against everything that runs in production. A verification passes
 * when the provider returns every field the consumer reads.
 * Authoring contract for interactive figures: docs/figures.md.
 */
type App = "Orders" | "Web" | "Billing";
type Version = { app: App; n: number; fields: string[] };

const version = (app: App, n: number, ...fields: string[]): Version => ({
  app,
  n,
  fields,
});

const PROVIDERS = [
  version("Orders", 1, "status", "total", "note"),
  version("Orders", 2, "status", "total", "amount"),
  version("Orders", 3, "status", "amount"),
];
const CONSUMERS = [
  version("Web", 1, "status", "total"),
  version("Web", 2, "status", "amount"),
  version("Billing", 1, "total"),
  version("Billing", 2, "amount"),
];
const ALL = [...PROVIDERS, ...CONSUMERS];
const APPS: App[] = ["Orders", "Web", "Billing"];

const name = (v: Version) => `${v.app} v${v.n}`;
const missing = (consumer: Version, provider: Version) =>
  consumer.fields.filter(field => !provider.fields.includes(field));

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.5rem; align-items: center; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  ul { list-style: none; margin: 0 0 1rem; padding: 0; }
  li { min-height: 3em; }
  li b { color: var(--text); font-weight: 600; }
  table { width: 100%; max-width: 30rem; table-layout: fixed; border-collapse: collapse; }
  caption { text-align: left; padding-bottom: 0.4rem; }
  th, td { border: 1px solid var(--border); padding: 0.3rem 0.25rem; text-align: center; font-weight: 400; overflow-wrap: anywhere; }
  td { height: 4.6em; vertical-align: middle; color: var(--text); }
  td.read { outline: 2px solid var(--accent); outline-offset: -3px; }
  td span { display: block; min-height: 1.5em; }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="deploy">deploy</button>
    <button type="button" data-action="reset">reset</button>
    <label>version <select>${ALL.map(v => `<option>${name(v)}</option>`).join("")}</select></label>
  </div>
  <p class="readout" role="status"></p>
  <ul aria-label="Running in production"></ul>
  <table>
    <caption>Verification results, consumer against provider</caption>
    <thead><tr><th scope="col">consumer</th>${PROVIDERS.map(p => `<th scope="col">${name(p)}</th>`).join("")}</tr></thead>
    <tbody></tbody>
  </table>`;

class DeployGate extends HTMLElement {
  declare deploy: HTMLButtonElement;
  declare select: HTMLSelectElement;
  declare readout: HTMLElement;
  declare running: HTMLUListElement;
  declare body: HTMLTableSectionElement;
  declare live: Record<App, Version>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.deploy = root.querySelector('[data-action="deploy"]')!;
    this.select = root.querySelector("select")!;
    this.readout = root.querySelector(".readout")!;
    this.running = root.querySelector("ul")!;
    this.body = root.querySelector("tbody")!;
    this.reset();

    this.select.addEventListener("change", () => this.render());
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      if (button.dataset.action === "reset") return this.reset();
      const chosen = ALL[this.select.selectedIndex];
      this.live[chosen.app] = chosen;
      this.render(`Deployed ${name(chosen)}. `);
    });
  }

  reset() {
    this.live = {
      Orders: PROVIDERS[0],
      Web: CONSUMERS[0],
      Billing: CONSUMERS[2],
    };
    this.select.selectedIndex = ALL.indexOf(CONSUMERS[1]);
    this.render();
  }

  /** The [consumer, provider] pairs the gate must read before this deploy. */
  checks(chosen: Version): [Version, Version][] {
    return chosen.app === "Orders"
      ? [
          [this.live.Web, chosen],
          [this.live.Billing, chosen],
        ]
      : [[chosen, this.live.Orders]];
  }

  render(done = "") {
    const chosen = ALL[this.select.selectedIndex];
    const checks = this.checks(chosen);
    const failures = checks.flatMap(([c, p]) => {
      const lost = missing(c, p);
      return lost.length
        ? [`${name(c)} reads ${lost.join(", ")}, which ${name(p)} lacks.`]
        : [];
    });
    const isLive = this.live[chosen.app] === chosen;
    const verdict = isLive
      ? `${name(chosen)} is in production.`
      : failures.length
        ? `Blocked: ${failures.join(" ")}`
        : `Safe to deploy ${name(chosen)}: every check it needs passes.`;
    this.readout.textContent = done + verdict;
    this.deploy.setAttribute(
      "aria-disabled",
      String(isLive || failures.length > 0),
    );

    this.running.innerHTML = APPS.map(app => {
      const v = this.live[app];
      const verb = app === "Orders" ? "returns" : "reads";
      return `<li><b>${name(v)}</b> is live and ${verb} ${v.fields.join(", ")}</li>`;
    }).join("");

    this.body.innerHTML = CONSUMERS.map(c => {
      const cells = PROVIDERS.map(p => {
        const lost = missing(c, p);
        const read = !isLive && checks.some(([x, y]) => x === c && y === p);
        const live = this.live[c.app] === c && this.live.Orders === p;
        return `<td class="${read ? "read" : ""}"><span>${lost.length ? `no ${lost.join(", ")}` : "pass"}</span><span>${live ? "live" : ""}</span></td>`;
      }).join("");
      return `<tr><th scope="row">${name(c)}</th>${cells}</tr>`;
    }).join("");
  }
}

customElements.define("gr-deploy-gate", DeployGate);
