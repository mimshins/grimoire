/**
 * <gr-tenant-leak> — one request path with six places where the tenant check can
 * be missing. The reader switches checks off and sees whose rows come back to a
 * user of Acme. A model of the logic, not a real database. Meaning is in text
 * and in the marker's shape; color only reinforces it.
 */
type Tenant = "Acme" | "Globex";
type Checks = Record<
  "token" | "key" | "local" | "carry" | "filter" | "rls",
  boolean
>;
type Path = "page" | "job";
type Step = { name: string; text: string; off?: boolean };

const ROWS: { id: string; tenant: Tenant }[] = [
  { id: "invoice A-101", tenant: "Acme" },
  { id: "invoice A-102", tenant: "Acme" },
  { id: "invoice G-201", tenant: "Globex" },
  { id: "invoice G-202", tenant: "Globex" },
];

const CHECKS: [keyof Checks, string][] = [
  ["token", "tenant from token"],
  ["key", "tenant in cache key"],
  ["carry", "tenant in job"],
  ["local", "setting ends with transaction"],
  ["filter", "filter in query"],
  ["rls", "row-level security"],
];

function run(path: Path, on: Checks) {
  const context: Tenant = on.token ? "Acme" : "Globex";
  const steps: Step[] = [
    {
      name: "Gateway",
      text: on.token
        ? "Reads Acme from the signed token."
        : "Believes the header, which says Globex.",
      off: !on.token,
    },
  ];
  let tenant: Tenant | null = context;

  if (path === "page") {
    const hit = !on.key || context === "Globex";
    steps.push({
      name: "Cache",
      text: !on.key
        ? "Key has no tenant. Hit: Globex's copy."
        : hit
          ? "Key names Globex. Hit: Globex's copy."
          : "Key names Acme. Miss.",
      off: !on.key,
    });
    if (hit) {
      for (const name of ["Connection", "Query", "Row policy"]) {
        steps.push({ name, text: "Not reached: the cache answered." });
      }
      const rows = ROWS.filter(row => row.tenant === "Globex");
      return { steps, rows, failed: false };
    }
  } else {
    tenant = on.carry ? context : null;
    steps.push({
      name: "Job message",
      text: tenant ? `Carries ${tenant}.` : "Carries only a report id.",
      off: !on.carry,
    });
  }

  const setting: Tenant | null = tenant ?? (on.local ? null : "Globex");
  steps.push({
    name: "Connection",
    text: tenant
      ? `Sets ${tenant} ${on.local ? "for this transaction" : "for the session"}.`
      : setting
        ? "Nothing set. Globex is left over."
        : "Nothing set, nothing left over.",
    off: !on.local,
  });
  const refused = on.filter && tenant === null;
  steps.push({
    name: "Query",
    text: !on.filter
      ? "No tenant condition."
      : refused
        ? "No tenant to filter by. Stops."
        : `Asks for tenant = ${tenant}.`,
    off: !on.filter,
  });
  const closed = !refused && on.rls && setting === null;
  steps.push({
    name: "Row policy",
    text: !on.rls
      ? "Switched off."
      : refused
        ? "Not reached."
        : closed
          ? "No tenant set. Allows no rows."
          : `Allows only ${setting}.`,
    off: !on.rls,
  });
  const rows =
    refused || closed
      ? []
      : ROWS.filter(
          row =>
            (!on.filter || row.tenant === tenant) &&
            (!on.rls || row.tenant === setting),
        );
  return { steps, rows, failed: refused || closed };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: flex; gap: 0.4rem; align-items: center; cursor: pointer; min-width: 0; }
  input { accent-color: var(--accent); flex: none; }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  select { flex: 1; min-width: 0; }
  .note { margin: 0 0 0.75rem; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  ol, ul { list-style: none; margin: 0; padding: 0; }
  ol { display: grid; gap: 0.35rem; margin-bottom: 1rem; }
  ol li { display: grid; grid-template-columns: 7.5rem minmax(0, 1fr); gap: 0.5rem; min-height: 3em; padding: 0.25rem 0.5rem; border: 1px solid var(--border); }
  ol li.off { border-style: dashed; border-color: var(--border-strong); }
  b { color: var(--text); font-weight: 600; }
  ul { display: grid; gap: 0.25rem; }
  ul li { display: flex; gap: 0.5rem; align-items: center; min-height: 1.5em; }
  .mark { flex: none; width: 8px; height: 8px; border: 1px solid var(--border-strong); }
  li.own .mark { background: var(--good); border-color: var(--good); }
  li.leak .mark { width: 4px; margin-inline: 2px; height: 12px; background: var(--critical); border-color: var(--critical); }
  li.leak { color: var(--text); font-weight: 600; }
  @media (max-width: 26rem) { ol li { grid-template-columns: minmax(0, 1fr); gap: 0; min-height: 4.5em; } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

class TenantLeak extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    const boxes = CHECKS.map(
      ([id, label]) =>
        `<label><input type="checkbox" name="${id}" checked> ${label}</label>`,
    ).join("");
    root.innerHTML = `
      <div class="controls" role="group" aria-label="Figure controls">
        <label>Request <select><option value="page">page load</option><option value="job">export job</option></select></label>
        ${boxes}
      </div>
      <p class="note">A user of <b>Acme</b> asks for the invoice report.</p>
      <p class="readout" role="status"></p>
      <ol aria-label="Steps of the request"></ol>
      <ul aria-label="Rows returned to the Acme user"></ul>`;
    const select = root.querySelector("select")!;
    select.value = this.getAttribute("path") === "job" ? "job" : "page";
    const inputs = [...root.querySelectorAll("input")];
    const update = () => {
      const path = select.value as Path;
      const on = Object.fromEntries(
        inputs.map(input => [input.name, input.checked]),
      ) as Checks;
      // A check that is not on this path cannot act.
      for (const input of inputs) {
        const unused = input.name === (path === "page" ? "carry" : "key");
        input.setAttribute("aria-disabled", String(unused));
        input.parentElement!.style.opacity = unused ? "0.45" : "";
      }
      this.render(path, on);
    };
    root.addEventListener("click", event => {
      const target = event.target as Element;
      if (target.getAttribute("aria-disabled") === "true") {
        event.preventDefault();
      }
    });
    root.addEventListener("change", update);
    update();
  }

  render(path: Path, on: Checks) {
    const root = this.shadowRoot!;
    const { steps, rows, failed } = run(path, on);
    root.querySelector("ol")!.innerHTML = steps
      .map(
        step =>
          `<li class="${step.off ? "off" : ""}"><b>${step.name}${step.off ? " (off)" : ""}</b><span>${step.text}</span></li>`,
      )
      .join("");
    root.querySelector("ul")!.innerHTML = ROWS.map(row => {
      const back = rows.includes(row);
      const own = row.tenant === "Acme";
      const state = back ? (own ? "own" : "leak") : "";
      const word = back ? (own ? "returned" : "LEAKED") : "not returned";
      return `<li class="${state}"><span class="mark"></span>${row.id}, ${row.tenant}: ${word}</li>`;
    }).join("");
    const leaked = rows.filter(row => row.tenant !== "Acme").length;
    root.querySelector(".readout")!.textContent = leaked
      ? `Leak: the Acme user receives ${leaked} rows that belong to Globex.`
      : failed
        ? "No leak: the request fails closed and returns nothing. The job needs a fix."
        : "No leak: the Acme user receives only Acme's rows.";
  }
}

customElements.define("gr-tenant-leak", TenantLeak);
