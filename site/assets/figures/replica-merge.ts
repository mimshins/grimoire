/**
 * <gr-replica-merge> — two offline replicas of one shopping list. The reader
 * edits either copy, then sends state from one to the other in any order, and
 * compares two merge rules on the same edits: last writer wins over the whole
 * list, and an add-wins set (OR-Set). Every edit takes the next number of one
 * shared counter, so the clocks are perfect and any loss comes from the rule.
 * Membership is stated in words, so color only reinforces it.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const ITEMS = ["milk", "eggs", "bread"];
type Id = "A" | "B";

type Replica = {
  /** Last writer wins: one copy of the whole list and the stamp of its write. */
  list: Set<string>;
  stamp: number;
  /** Add-wins set: every add has a unique tag, and a remove records tags. */
  adds: Map<string, string>;
  removed: Set<string>;
};

const start = (): Replica => ({
  list: new Set(["milk", "eggs"]),
  stamp: 0,
  adds: new Map([
    ["s1", "milk"],
    ["s2", "eggs"],
  ]),
  removed: new Set(),
});

const inSet = (replica: Replica, item: string) =>
  [...replica.adds].some(
    ([tag, value]) => value === item && !replica.removed.has(tag),
  );

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  .readout { margin: 0 0 0.9rem; min-height: 9em; color: var(--text); }
  .stage { display: grid; grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); gap: 1rem; }
  section { border: 1px solid var(--border); padding: 0.75rem; min-width: 0; }
  h4 { margin: 0; font: 600 0.75rem var(--font-mono); color: var(--text); }
  p { margin: 0.6rem 0 0.25rem; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.35rem; }
  li { border: 1px solid var(--accent); color: var(--text); padding: 0.3rem 0; text-align: center; }
  li.out { border: 1px dashed var(--border-strong); color: var(--muted); }
  li span { display: block; }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>replica <select name="replica"><option>A</option><option>B</option></select></label>
    <label>item <select name="item">${ITEMS.map(item => `<option>${item}</option>`).join("")}</select></label>
    <button type="button" data-action="add">add</button>
    <button type="button" data-action="remove">remove</button>
    <button type="button" data-action="AB">send A → B</button>
    <button type="button" data-action="BA">send B → A</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage"></div>`;

class ReplicaMerge extends HTMLElement {
  declare replicas: Record<Id, Replica>;
  declare clock: number;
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
      const action = button.dataset.action!;
      if (action === "reset") this.reset();
      else if (action === "AB") this.send("A", "B");
      else if (action === "BA") this.send("B", "A");
      else this.edit(action === "add");
    });
    root.addEventListener("change", () => this.render());
  }

  reset() {
    this.replicas = { A: start(), B: start() };
    this.clock = 0;
    this.message =
      "A and B are offline and hold the same list. Edit each one, then send state across.";
    this.render();
  }

  selected(name: string) {
    return this.shadowRoot!.querySelector<HTMLSelectElement>(
      `select[name="${name}"]`,
    )!.value;
  }

  edit(add: boolean) {
    const id = this.selected("replica") as Id;
    const item = this.selected("item");
    const replica = this.replicas[id];
    replica.stamp = ++this.clock;
    if (add) {
      replica.list.add(item);
      replica.adds.set(`${id}${this.clock}`, item);
    } else {
      replica.list.delete(item);
      for (const [tag, value] of replica.adds) {
        if (value === item) replica.removed.add(tag);
      }
    }
    this.message = `Edit ${this.clock}: ${id} ${add ? "added" : "removed"} ${item}. The other replica does not know yet.`;
    this.render();
  }

  send(from: Id, to: Id) {
    const source = this.replicas[from];
    const target = this.replicas[to];
    const newer = source.stamp > target.stamp;
    const lww = newer
      ? `${to} replaced its whole list with the copy from ${from}.`
      : `${to} kept its own list, because it is not older.`;
    if (newer) {
      target.list = new Set(source.list);
      target.stamp = source.stamp;
    }
    const before = target.adds.size + target.removed.size;
    for (const [tag, value] of source.adds) target.adds.set(tag, value);
    for (const tag of source.removed) target.removed.add(tag);
    const merged =
      target.adds.size + target.removed.size > before
        ? `merged the two histories`
        : `learned nothing new, and nothing changed`;
    this.message = `${from} sent its state to ${to}. Last writer wins: ${lww} Add-wins set: ${to} ${merged}.${this.verdict()}`;
    this.render();
  }

  /** Compares the two rules, once both replicas hold the same state. */
  verdict() {
    const { A, B } = this.replicas;
    // After a send the target holds a superset, so equal sizes mean equal sets.
    const same =
      A.stamp === B.stamp &&
      A.adds.size === B.adds.size &&
      A.removed.size === B.removed.size;
    if (!same) return "";
    const differ = ITEMS.filter(item => A.list.has(item) !== inSet(A, item));
    return differ.length
      ? ` A and B now agree, but the two rules differ on: ${differ.join(", ")}.`
      : " A and B now agree, and so do the two rules.";
  }

  render() {
    const root = this.shadowRoot!;
    const slots = (has: (item: string) => boolean) =>
      ITEMS.map(
        item =>
          `<li class="${has(item) ? "in" : "out"}">${item}<span>${has(item) ? "in" : "out"}</span></li>`,
      ).join("");
    root.querySelector(".stage")!.innerHTML = (["A", "B"] as const)
      .map(id => {
        const replica = this.replicas[id];
        return `<section aria-label="Replica ${id}">
          <h4>Replica ${id}</h4>
          <p>last writer wins (stamp ${replica.stamp})</p>
          <ul>${slots(item => replica.list.has(item))}</ul>
          <p>add-wins set (${replica.adds.size} adds, ${replica.removed.size} removed)</p>
          <ul>${slots(item => inSet(replica, item))}</ul>
        </section>`;
      })
      .join("");
    root.querySelector(".readout")!.textContent = this.message;
    const replica = this.replicas[this.selected("replica") as Id];
    const item = this.selected("item");
    root
      .querySelector('[data-action="remove"]')!
      .setAttribute(
        "aria-disabled",
        String(!replica.list.has(item) && !inSet(replica, item)),
      );
  }
}

customElements.define("gr-replica-merge", ReplicaMerge);
