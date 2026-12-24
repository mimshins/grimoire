/**
 * A toy plan and apply. Code, state and the real cloud are three columns; the
 * reader edits code and the real world, plans, and applies. Ids are counters.
 */

type Option = { label: string; fixed: string };
type Thing = { value: number; id: number };
type Action = "create" | "update" | "replace" | "destroy" | "none";
type Row = { action: Action; prior: Thing | null; drifted: boolean };

const RESOURCES: { name: string; options: Option[] }[] = [
  {
    name: "network",
    options: [
      { label: "10.0/16", fixed: "a" },
      { label: "10.1/16", fixed: "b" },
    ],
  },
  {
    name: "database",
    options: [
      { label: "z1 20GB", fixed: "z1" },
      { label: "z1 50GB", fixed: "z1" },
      { label: "z2 20GB", fixed: "z2" },
    ],
  },
  {
    name: "bucket",
    options: [
      { label: "private", fixed: "" },
      { label: "public", fixed: "" },
    ],
  },
];

const VERB: Record<Action, string> = {
  create: "+ create",
  update: "~ update in place",
  replace: "-/+ replace: destroy, then create",
  destroy: "- destroy",
  none: "no change",
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label.check { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  .cols { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.25rem 0.5rem; }
  .head { color: var(--muted); text-transform: uppercase; letter-spacing: 0.08em; }
  fieldset { border: 0; border-top: 1px solid var(--border); margin: 0.6rem 0 0; padding: 0.4rem 0 0; min-width: 0; }
  legend { padding: 0 0.4rem 0 0; color: var(--text); font-weight: 600; }
  .cols label { display: block; min-width: 0; }
  select { width: 100%; }
  .state { display: flex; align-items: center; min-height: 2rem; font-variant-numeric: tabular-nums; }
  .extra { grid-column: 3; min-height: 1.5em; color: var(--text); }
  .plan { margin: 0; min-height: 3em; color: var(--muted); }
  .plan[data-changes] { color: var(--text); font-weight: 600; }
  .readout { margin: 0.8rem 0 0; min-height: 9em; color: var(--text); }
  @media (min-width: 34rem) { .readout { min-height: 4.5em; } .plan { min-height: 1.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="plan">plan</button>
    <button type="button" data-action="apply">apply</button>
    <button type="button" data-action="lose">lose state</button>
    <button type="button" data-action="reset">reset</button>
    <label class="check"><input type="checkbox" checked> refresh first</label>
  </div>
  <div class="cols head" aria-hidden="true"><span>code</span><span>state</span><span>real</span></div>
  ${RESOURCES.map(({ name, options }) => {
    const choices = `<option value="">none</option>${options.map((o, i) => `<option value="${i}">${o.label}</option>`).join("")}`;
    return `<fieldset data-row>
    <legend>${name}</legend>
    <div class="cols">
      <label><select data-kind="code" aria-label="${name} in code">${choices}</select></label>
      <span class="state"></span>
      <label><select data-kind="real" aria-label="${name} in the real cloud">${choices}</select></label>
      <span class="extra"></span>
    </div>
    <p class="plan"></p>
  </fieldset>`;
  }).join("")}
  <p class="readout" role="status"></p>`;

class PlanApply extends HTMLElement {
  declare code: (number | null)[];
  declare state: (Thing | null)[];
  declare real: (Thing | null)[];
  /** Real objects that no state entry points to any more. */
  declare untracked: number[];
  declare rows: Row[] | null;
  declare nextId: number;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.reset();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const action = button.dataset.action;
      if (action === "plan") this.plan();
      else if (action === "apply") this.apply();
      else if (action === "lose") this.lose();
      else this.reset();
    });
    root.addEventListener("change", event => {
      const target = event.target as HTMLInputElement | HTMLSelectElement;
      if (target instanceof HTMLSelectElement) this.edit(target);
      else this.message = "Refresh setting changed. Plan again.";
      this.rows = null;
      this.render();
    });
  }

  reset() {
    this.code = [0, 0, 0];
    this.state = [{ value: 0, id: 1 }, { value: 0, id: 2 }, null];
    this.real = [{ value: 0, id: 1 }, { value: 0, id: 2 }, null];
    this.untracked = [0, 0, 0];
    this.nextId = 3;
    this.rows = null;
    this.message =
      "The code asks for a bucket that does not exist yet. Press plan.";
    this.shadowRoot!.querySelector("input")!.checked = true;
    this.render();
  }

  edit(select: HTMLSelectElement) {
    const i = [...this.shadowRoot!.querySelectorAll("[data-row]")].indexOf(
      select.closest("[data-row]")!,
    );
    const value = select.value === "" ? null : Number(select.value);
    const name = RESOURCES[i].name;
    if (select.dataset.kind === "code") {
      this.code[i] = value;
      this.message = `You edited the code for the ${name}. Nothing is real until you plan and apply.`;
      return;
    }
    const old = this.real[i];
    this.real[i] =
      value === null ? null : { value, id: old ? old.id : this.nextId++ };
    this.message = `Someone changed the ${name} by hand. The state does not know yet.`;
  }

  plan() {
    const refresh = this.shadowRoot!.querySelector("input")!.checked;
    this.rows = RESOURCES.map((resource, i) => {
      const known = this.state[i];
      let prior = known;
      if (refresh && known) {
        const found = this.real[i];
        prior = found?.id === known.id ? { ...found } : null;
      }
      const drifted = refresh && known !== null && prior?.value !== known.value;
      const want = this.code[i];
      let action: Action = "none";
      if (want === null) action = prior ? "destroy" : "none";
      else if (!prior) action = "create";
      else if (prior.value !== want) {
        const same =
          resource.options[prior.value].fixed === resource.options[want].fixed;
        action = same ? "update" : "replace";
      }
      return { action, prior, drifted };
    });

    const count = (a: Action) => this.rows!.filter(r => r.action === a).length;
    const drifted = RESOURCES.filter((_, i) => this.rows![i].drifted).map(
      r => r.name,
    );
    const note = !refresh
      ? " It trusted the state and did not look at the real column."
      : drifted.length
        ? ` Refresh found drift in: ${drifted.join(", ")}.`
        : "";
    this.message = `Plan: ${count("create")} to create, ${count("update")} to update, ${count("replace")} to replace, ${count("destroy")} to destroy.${note}`;
    this.render();
  }

  apply() {
    const failed: string[] = [];
    let lost = 0;
    let duplicates = 0;
    this.rows!.forEach(({ action, prior }, i) => {
      const found = this.real[i];
      const mine = found !== null && found.id === prior?.id;
      this.state[i] = prior && { ...prior };
      if (action === "none") return;
      if (action === "update") {
        if (!mine) return void failed.push(RESOURCES[i].name);
        found.value = this.code[i]!;
        this.state[i] = { ...found };
        return;
      }
      if (action !== "create" && mine) {
        this.real[i] = null;
        lost++;
      }
      this.state[i] = null;
      if (action === "destroy") return;
      if (this.real[i]) {
        this.untracked[i]++;
        duplicates++;
      }
      this.real[i] = { value: this.code[i]!, id: this.nextId++ };
      this.state[i] = { ...this.real[i]! };
    });
    this.rows = null;
    const parts = [failed.length ? "Applied with errors." : "Applied."];
    if (lost) parts.push(`Old objects destroyed: ${lost}.`);
    if (duplicates)
      parts.push(
        `New duplicates: ${duplicates}. The old copies still run, and no state tracks them.`,
      );
    if (failed.length)
      parts.push(
        `Failed: ${failed.join(", ")}. The object in the state is gone, so it cannot be updated.`,
      );
    this.message = parts.join(" ");
    this.render();
  }

  lose() {
    this.state = [null, null, null];
    this.rows = null;
    this.message =
      "The state file is gone. The real objects still run. Press plan.";
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    root.querySelectorAll("[data-row]").forEach((element, i) => {
      const [code, real] = element.querySelectorAll("select");
      code.value = String(this.code[i] ?? "");
      real.value = String(this.real[i]?.value ?? "");
      const known = this.state[i];
      element.querySelector(".state")!.textContent = known
        ? `${RESOURCES[i].options[known.value].label} #${known.id}`
        : "no record";
      element.querySelector(".extra")!.textContent = this.untracked[i]
        ? `+${this.untracked[i]} untracked`
        : "";
      const line = element.querySelector<HTMLElement>(".plan")!;
      const action = this.rows?.[i].action;
      line.textContent = `plan: ${action ? VERB[action] : "not computed"}`;
      line.toggleAttribute(
        "data-changes",
        action !== undefined && action !== "none",
      );
    });
    root
      .querySelector('[data-action="apply"]')!
      .setAttribute("aria-disabled", String(this.rows === null));
    root.querySelector(".readout")!.textContent = this.message;
  }
}

customElements.define("gr-plan-apply", PlanApply);
