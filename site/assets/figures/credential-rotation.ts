/**
 * <gr-credential-rotation> — rotate a database password across four servers.
 * The database accepts one password or two during a rotation. After every step
 * each server opens one new connection, and the figure counts the refusals.
 * Words and border style carry the state; color only reinforces it.
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, and every part that changes with state has a reserved
 * size, so the figure never shifts.
 */
const SERVERS = ["A", "B", "C", "D"];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  p { margin: 0 0 0.75rem; }
  .db { color: var(--text); border: 1px solid var(--border-strong); padding: 0.5rem 0.75rem; }
  ul { list-style: none; margin: 0 0 0.75rem; padding: 0; display: grid; gap: 0.35rem; }
  li { display: grid; grid-template-columns: 5.5rem 5rem minmax(0, 1fr); gap: 0.5rem; padding: 0.35rem 0.75rem; border: 1px solid var(--border); }
  li.refused { border: 1px dashed var(--critical); color: var(--text); }
  .total { font-variant-numeric: tabular-nums; }
  .readout { min-height: 6em; color: var(--text); margin: 0; }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="change">set new password</button>
    <button type="button" data-action="reload">reload one server</button>
    <button type="button" data-action="retire">remove old password</button>
    <button type="button" data-action="reset">reset</button>
    <label>database accepts
      <select>
        <option value="1">one password</option>
        <option value="2">two passwords</option>
      </select>
    </label>
  </div>
  <p class="db"></p>
  <ul aria-label="Servers"></ul>
  <p class="total"></p>
  <p class="readout" role="status"></p>`;

class CredentialRotation extends HTMLElement {
  declare root: ShadowRoot;
  /** How many passwords the database can accept at once. */
  declare slots: 1 | 2;
  /** Newest password version. */
  declare latest: number;
  /** Versions the database accepts. */
  declare accepted: number[];
  /** The version each server holds. */
  declare held: number[];
  declare refusedTotal: number;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    this.root = this.attachShadow({ mode: "open" });
    this.root.adoptedStyleSheets = [styles];
    this.root.innerHTML = TEMPLATE;
    const select = this.root.querySelector("select")!;
    this.slots = this.getAttribute("accepts") === "2" ? 2 : 1;
    select.value = String(this.slots);
    this.reset();

    this.root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.act(button.dataset.action!);
    });
    select.addEventListener("change", () => {
      this.slots = select.value === "2" ? 2 : 1;
      this.reset();
    });
  }

  reset() {
    this.latest = 1;
    this.accepted = [1];
    this.held = SERVERS.map(() => 1);
    this.refusedTotal = 0;
    this.message =
      this.slots === 1
        ? "The database holds one password. Set a new one and watch the servers."
        : "The database can hold two passwords. Set a new one and watch the servers.";
    this.render();
  }

  rotating() {
    return this.accepted.length > 1 || this.held.some(v => v !== this.latest);
  }

  stale() {
    return this.held.findIndex(v => v !== this.latest);
  }

  act(action: string) {
    if (action === "reset") return this.reset();
    let step: string;
    if (action === "change") {
      this.latest += 1;
      this.accepted =
        this.slots === 1 ? [this.latest] : [this.latest - 1, this.latest];
      step = `The database now accepts ${this.versions()}.`;
    } else if (action === "reload") {
      const index = this.stale();
      this.held[index] = this.latest;
      step = `Server ${SERVERS[index]} reloaded and now holds v${this.latest}.`;
    } else {
      this.accepted = [this.latest];
      step = `The database removed the old password.`;
    }
    const refused = this.held.filter(v => !this.accepted.includes(v)).length;
    this.refusedTotal += refused;
    const outcome =
      refused === 0
        ? "Every server's new connection was accepted."
        : `${refused} of ${SERVERS.length} servers ${refused === 1 ? "was" : "were"} refused.`;
    const done = this.rotating() ? "" : " The rotation is complete.";
    this.message = `${step} ${outcome}${done}`;
    this.render();
  }

  versions() {
    return this.accepted.map(v => `v${v}`).join(" and ");
  }

  render() {
    this.root.querySelector(".db")!.textContent =
      `Database accepts: ${this.versions()}`;
    this.root.querySelector("ul")!.innerHTML = SERVERS.map((name, i) => {
      const ok = this.accepted.includes(this.held[i]);
      return `<li class="${ok ? "" : "refused"}"><span>Server ${name}</span><span>holds v${this.held[i]}</span><span>${ok ? "■ accepted" : "✕ REFUSED"}</span></li>`;
    }).join("");
    this.root.querySelector(".total")!.textContent =
      `Refused connections so far: ${this.refusedTotal}`;
    this.root.querySelector(".readout")!.textContent = this.message;

    const disabled: Record<string, boolean> = {
      change: this.rotating(),
      reload: this.stale() === -1,
      retire: this.accepted.length < 2,
      reset: false,
    };
    for (const button of this.root.querySelectorAll("button")) {
      button.setAttribute(
        "aria-disabled",
        String(disabled[button.dataset.action!]),
      );
    }
  }
}

customElements.define("gr-credential-rotation", CredentialRotation);
