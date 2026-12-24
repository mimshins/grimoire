/**
 * <gr-contract-check> — one caller, one interface, six implementations. Choose
 * an implementation and see which promise of the interface it breaks, and what
 * the unchanged caller then sees. A simulation: nothing is stored.
 *
 * Authoring contract for interactive figures: docs/figures.md. Every promise and
 * every step of the caller has a row at all times, so the figure never shifts.
 */
const PROMISES = [
  { rule: "precondition", text: "put accepts up to 5 MB" },
  { rule: "postcondition", text: "get returns stored bytes unchanged" },
  { rule: "exceptions", text: "throws only Unavailable or NotFound" },
  { rule: "history", text: "a stored key is never removed" },
];

const STEPS = [
  'put("audit", 3 MB)',
  "catch Unavailable: retry later",
  'a month on: get("audit")',
];

type Impl = {
  name: string;
  does: string;
  /** Indexes into PROMISES. */
  broken: number[];
  /** What the caller sees at each step. */
  seen: string[];
  verdict: string;
};

const IMPLS: Record<string, Impl> = {
  disk: {
    name: "DiskStore",
    does: "writes each object to a file",
    broken: [],
    seen: ["returns", "nothing to catch", "the same 3 MB"],
    verdict: "The caller works, as it was written to.",
  },
  encrypted: {
    name: "EncryptedStore",
    does: "encrypts on the way in, decrypts on the way out",
    broken: [],
    seen: ["returns", "nothing to catch", "the same 3 MB"],
    verdict:
      "The stored bytes differ, but the caller cannot tell. This is a safe subtype.",
  },
  small: {
    name: "SmallStore",
    does: "rejects objects over 1 MB",
    broken: [0, 2],
    seen: ["throws TooLarge", "not caught: the job crashes", "never runs"],
    verdict:
      "It asks more of the caller than the interface does, and fails with a new error.",
  },
  readonly: {
    name: "ArchiveStore",
    does: "serves old objects and refuses writes",
    broken: [0, 2],
    seen: ["throws ReadOnly", "not caught: the job crashes", "never runs"],
    verdict: "No put is acceptable to it, so it was never a full BlobStore.",
  },
  trim: {
    name: "TrimStore",
    does: "drops trailing zero bytes to save space",
    broken: [1],
    seen: ["returns", "nothing to catch", "fewer bytes, no error"],
    verdict:
      "Nothing throws. The damage is silent, and shows far from its cause.",
  },
  cache: {
    name: "CacheStore",
    does: "evicts old objects when memory is full",
    broken: [3],
    seen: ["returns", "nothing to catch", "throws NotFound"],
    verdict:
      "Each call looks right on its own. Only the life of the object breaks the promise.",
  },
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); container-type: inline-size; }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1.25rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  h4 { margin: 0 0 0.4rem; font: 600 0.75rem var(--font-mono); color: var(--text); }
  .does { margin: 0 0 0.9rem; min-height: 3em; color: var(--text); }
  .stage { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.9rem; }
  ol, ul { list-style: none; margin: 0; padding: 0; }
  li { border: 1px solid var(--border); padding: 0.3rem 0.5rem; margin-bottom: 0.35rem; min-height: 4.5em; overflow-wrap: anywhere; }
  li strong { display: block; color: var(--text); font-weight: 600; }
  li.broken { border-color: var(--critical); outline: 1px solid var(--critical); outline-offset: -2px; }
  .readout { margin: 0.6rem 0 0; min-height: 4.5em; color: var(--text); }
  @container (max-width: 34rem) {
    .stage { grid-template-columns: minmax(0, 1fr); }
    .readout { min-height: 7.5em; }
  }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>implementation <select>${Object.entries(IMPLS)
      .map(([key, impl]) => `<option value="${key}">${impl.name}</option>`)
      .join("")}</select></label>
  </div>
  <p class="does"></p>
  <div class="stage">
    <div><h4>the caller, never edited</h4><ol></ol></div>
    <div><h4>promises of BlobStore</h4><ul></ul></div>
  </div>
  <p class="readout" role="status"></p>`;

class ContractCheck extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.render("disk");
    root.addEventListener("change", event => {
      this.render((event.target as HTMLSelectElement).value);
    });
  }

  render(key: string) {
    const root = this.shadowRoot!;
    const impl = IMPLS[key];
    root.querySelector(".does")!.textContent = `${impl.name} ${impl.does}.`;
    root.querySelector("ol")!.innerHTML = STEPS.map(
      (step, i) => `<li><strong>${i + 1}. ${step}</strong>${impl.seen[i]}</li>`,
    ).join("");
    root.querySelector("ul")!.innerHTML = PROMISES.map(({ rule, text }, i) => {
      const broken = impl.broken.includes(i);
      return `<li class="${broken ? "broken" : ""}"><strong>${broken ? "BROKEN" : "kept"}: ${rule}</strong>${text}</li>`;
    }).join("");
    const broken = impl.broken.map(i => PROMISES[i].rule).join(" and ");
    root.querySelector(".readout")!.textContent =
      `${impl.name} ${broken ? `breaks the ${broken} promise${impl.broken.length > 1 ? "s" : ""}` : "keeps all four promises"}. ${impl.verdict}`;
  }
}

customElements.define("gr-contract-check", ContractCheck);
