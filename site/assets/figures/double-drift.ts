/**
 * <gr-double-drift> — five tests of one sign-up function. The reader changes the
 * real user store or the code, and sees which tests notice. The five tests run
 * for real against small in-memory objects; the "real store" is a simulation.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
type Outcome = "added" | "taken";

type Store = {
  has(email: string): boolean;
  add(email: string): Outcome;
};

type Change = "none" | "throws" | "case" | "rewrite" | "bug";

const CHANGES: Record<Change, { label: string; message: string }> = {
  none: {
    label: "no change",
    message: "Nothing changed, so all five tests pass.",
  },
  throws: {
    label: "Store: a duplicate now throws",
    message:
      "The real store now throws on a duplicate. Only the test that runs against it fails.",
  },
  case: {
    label: "Store: letter case is ignored",
    message:
      "The real store now treats Ana and ana as one user. All pass, because no test asks about letter case.",
  },
  rewrite: {
    label: "Code: reads before it writes",
    message:
      "Your function now calls has before add and behaves the same. The mock test fails anyway.",
  },
  bug: {
    label: "Code: mails a taken address",
    message:
      "Your function now mails people who already have an account. The stub and fake tests catch it.",
  },
};

/** A user store that works. The same class is the fake and, patched, the real one. */
class MemoryStore implements Store {
  private readonly emails = new Set<string>();
  has(email: string) {
    return this.emails.has(email);
  }
  add(email: string): Outcome {
    if (this.emails.has(email)) return "taken";
    this.emails.add(email);
    return "added";
  }
}

function realStore(change: Change): Store {
  const store = new MemoryStore();
  const key = (email: string) =>
    change === "case" ? email.toLowerCase() : email;
  return {
    has: email => store.has(key(email)),
    add(email) {
      const outcome = store.add(key(email));
      if (outcome === "taken" && change === "throws") {
        throw new Error("duplicate key error");
      }
      return outcome;
    },
  };
}

function signUp(
  change: Change,
  users: Store,
  mail: string[],
  email: string,
): Outcome {
  if (change === "rewrite" && users.has(email)) return "taken";
  const outcome = users.add(email);
  if (outcome === "added" || change === "bug") mail.push(email);
  return outcome;
}

function expect(what: string, got: unknown, want: unknown) {
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)];
  if (a !== b) throw new Error(`${what}: got ${a}, expected ${b}`);
}

const ANA = "ana@x.test";

function contract(store: Store) {
  expect("first add", store.add(ANA), "added");
  expect("second add", store.add(ANA), "taken");
}

const TESTS: { name: string; uses: string; run: (change: Change) => void }[] = [
  {
    name: "Stub test",
    uses: "stubbed store",
    run(change) {
      const mail: string[] = [];
      const stub: Store = { has: () => false, add: () => "taken" };
      expect("result", signUp(change, stub, mail, ANA), "taken");
      expect("mail sent", mail, []);
    },
  },
  {
    name: "Mock test",
    uses: "expects one add",
    run(change) {
      let adds = 0;
      const mock: Store = {
        has: () => {
          throw new Error("unexpected call: has");
        },
        add: () => {
          adds += 1;
          return "added";
        },
      };
      signUp(change, mock, [], ANA);
      expect("add calls", adds, 1);
    },
  },
  {
    name: "Fake test",
    uses: "fake store",
    run(change) {
      const fake = new MemoryStore();
      const mail: string[] = [];
      expect("first result", signUp(change, fake, mail, ANA), "added");
      expect("second result", signUp(change, fake, mail, ANA), "taken");
      expect("mails sent", mail.length, 1);
    },
  },
  {
    name: "Contract, fake",
    uses: "fake store",
    run: () => contract(new MemoryStore()),
  },
  {
    name: "Contract, real",
    uses: "real store",
    run: change => contract(realStore(change)),
  },
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: flex; flex-direction: column; gap: 0.3rem; max-width: 22rem; }
  select { width: 100%; }
  .readout { margin: 0 0 0.9rem; min-height: 4.5em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: 4.5em 10rem minmax(0, 1fr); gap: 0 0.75rem; padding: 0.45rem 0; border-top: 1px solid var(--border); min-height: 3em; align-content: start; }
  .verdict { font-weight: 600; color: var(--good); border: 1px solid currentColor; text-align: center; align-self: start; }
  li.fail .verdict { color: var(--critical); border-width: 2px; }
  .name { color: var(--text); }
  .name small { display: block; font-size: inherit; color: var(--muted); }
  .why { overflow-wrap: anywhere; }
  @media (max-width: 34rem) {
    li { grid-template-columns: 4.5em minmax(0, 1fr); min-height: 6.5em; }
    .why { grid-column: 1 / -1; }
    .readout { min-height: 6em; }
  }
  @media print { .controls { display: none; } }
`);

class DoubleDrift extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    const options = Object.entries(CHANGES)
      .map(([id, { label }]) => `<option value="${id}">${label}</option>`)
      .join("");
    root.innerHTML = `
      <div class="controls"><label>Change one thing<select>${options}</select></label></div>
      <p class="readout" role="status"></p>
      <ul aria-label="Test results">${TESTS.map(
        test =>
          `<li><span class="verdict"></span><span class="name">${test.name}<small>${test.uses}</small></span><span class="why"></span></li>`,
      ).join("")}</ul>`;
    const select = root.querySelector("select")!;
    const readout = root.querySelector(".readout")!;
    const rows = root.querySelectorAll("li");

    const show = () => {
      const change = select.value as Change;
      readout.textContent = CHANGES[change].message;
      TESTS.forEach((test, i) => {
        let failure = "";
        try {
          test.run(change);
        } catch (error) {
          failure = (error as Error).message;
        }
        const row = rows[i];
        row.classList.toggle("fail", failure !== "");
        row.querySelector(".verdict")!.textContent = failure ? "FAIL" : "PASS";
        row.querySelector(".why")!.textContent = failure;
      });
    };
    select.addEventListener("change", show);
    show();
  }
}

customElements.define("gr-double-drift", DoubleDrift);
