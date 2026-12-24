/**
 * <gr-context-lens> — the word "customer" held as one shared model or as one
 * model per bounded context. Pick a change request and see which teams edit a
 * model, which only update a translation, and which are untouched. The status
 * line on each card carries the meaning in words; outlines only reinforce it.
 *
 * Authoring contract for interactive figures: docs/figures.md. Both views are
 * stacked in the same grid cell, so switching never changes the size.
 */
const TEAMS = [
  {
    name: "Sales",
    means: "Someone we may sell to",
    fields: ["lead stage", "account owner"],
  },
  {
    name: "Billing",
    means: "The party that pays",
    fields: ["billing address", "payment terms"],
  },
  {
    name: "Shipping",
    means: "Whoever receives a parcel",
    fields: ["delivery address", "delivery window"],
  },
  {
    name: "Support",
    means: "A person who opens tickets",
    fields: ["contact channel", "open tickets"],
  },
];
const PUBLISHED = ["customer ID", "name"];

// `published` marks a change to data that Sales sends to the other contexts.
const CHANGES = [
  { label: "Billing adds a tax-exempt flag", owner: 1, field: "tax exempt" },
  {
    label: "Shipping allows several addresses",
    owner: 2,
    field: "more addresses",
  },
  { label: "Support adds a priority tier", owner: 3, field: "priority tier" },
  {
    label: "Sales splits the published name",
    owner: 0,
    field: "legal + trade name",
    published: true,
  },
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); outline: 1px solid var(--accent); outline-offset: -3px; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; min-width: 0; }
  .cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.6rem; }
  .card { display: flex; flex-direction: column; gap: 0.5rem; padding: 0.6rem; border: 1px solid var(--border); }
  .card[data-state="edits"] { border-color: var(--accent); outline: 2px solid var(--accent); outline-offset: -3px; }
  .card[data-state="follows"] { border-style: dashed; border-color: var(--text); }
  h4, p { margin: 0; }
  h4 { font: 600 0.75rem/1.5 var(--font-mono); color: var(--text); text-transform: uppercase; letter-spacing: 0.08em; }
  .stack { display: grid; flex: 1; }
  .stack > div { grid-area: 1 / 1; visibility: hidden; }
  .stack > div.on { visibility: visible; }
  .means { min-height: 3em; margin-bottom: 0.4rem; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { min-height: 1.5em; }
  li.new { min-height: 3em; color: var(--text); font-weight: 600; }
  .status { min-height: 3em; padding-top: 0.4rem; border-top: 1px solid var(--border); color: var(--text); }
  .readout { margin-top: 0.9rem; min-height: 4.5em; color: var(--text); }
  @media (max-width: 40rem) { .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); } .readout { min-height: 7.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-view="shared">one shared model</button>
    <button type="button" data-view="bounded">bounded contexts</button>
    <label>change <select>${CHANGES.map((change, i) => `<option value="${i}">${change.label}</option>`).join("")}</select></label>
  </div>
  <div class="cards">${TEAMS.map(
    team => `<section class="card" aria-label="${team.name}">
      <h4>${team.name}</h4>
      <div class="stack">
        <div data-model="shared"><p class="means">One "Customer" record for everyone</p><ul></ul></div>
        <div data-model="bounded"><p class="means">${team.means}</p><ul></ul></div>
      </div>
      <p class="status"></p>
    </section>`,
  ).join("")}</div>
  <p class="readout" role="status"></p>`;

type View = "shared" | "bounded";

const items = (fields: string[], added: string | false) =>
  fields.map(field => `<li>${field}</li>`).join("") +
  `<li class="new">${added ? `+ ${added}` : ""}</li>`;

class ContextLens extends HTMLElement {
  declare view: View;
  declare change: (typeof CHANGES)[number];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.view = "shared";
    this.change = CHANGES[0];
    this.render();
    root.addEventListener("click", event => {
      const view = (event.target as Element).closest("button")?.dataset.view as
        | View
        | undefined;
      if (!view) return;
      this.view = view;
      this.render();
    });
    root.querySelector("select")!.addEventListener("change", event => {
      this.change = CHANGES[Number((event.target as HTMLSelectElement).value)];
      this.render();
    });
  }

  render() {
    const root = this.shadowRoot!;
    const { view, change } = this;
    const shared = view === "shared";
    const everything = [...PUBLISHED, ...TEAMS.flatMap(team => team.fields)];

    for (const button of root.querySelectorAll<HTMLElement>("[data-view]")) {
      button.setAttribute("aria-pressed", String(button.dataset.view === view));
    }
    root.querySelectorAll<HTMLElement>(".card").forEach((card, i) => {
      const owner = i === change.owner;
      const state = owner
        ? "edits"
        : shared || change.published
          ? "follows"
          : "none";
      card.dataset.state = state;
      card.querySelector('[data-model="shared"] ul')!.innerHTML = items(
        everything,
        change.field,
      );
      card.querySelector('[data-model="bounded"] ul')!.innerHTML = items(
        [...PUBLISHED, ...TEAMS[i].fields],
        owner && change.field,
      );
      for (const model of card.querySelectorAll<HTMLElement>("[data-model]")) {
        model.classList.toggle("on", model.dataset.model === view);
      }
      card.querySelector(".status")!.textContent = {
        edits: shared ? "Edits the shared model" : "Edits its own model",
        follows: shared ? "Must review the change" : "Updates its translation",
        none: "Untouched",
      }[state];
    });

    const name = TEAMS[change.owner].name;
    let text;
    if (shared) {
      text = `One shared model: ${name} edits a record that all ${TEAMS.length} teams read, so the other ${TEAMS.length - 1} must agree before it ships.`;
    } else if (change.published) {
      text = `Bounded contexts: the change is to data ${name} publishes, so ${name} edits its model and the ${TEAMS.length - 1} consumers update their translations.`;
    } else {
      text = `Bounded contexts: the new field stays inside ${name}. No other team changes anything.`;
    }
    root.querySelector(".readout")!.textContent = text;
  }
}

customElements.define("gr-context-lens", ContextLens);
