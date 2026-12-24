/**
 * <gr-upload-threats> — a small data flow diagram of a file upload feature. The
 * reader turns controls on and sees which threats stay open, which are only
 * reduced, and which are closed. State is written in words on every mark, so
 * nothing depends on color. The rules are a simplification, stated in the guide.
 * Authoring contract: docs/figures.md.
 */
const CONTROLS = {
  login: "login check",
  owner: "ownership check",
  names: "server-made names",
  limit: "size limit",
  patch: "patched parser",
  sandbox: "sandboxed worker",
  domain: "separate download domain",
  log: "audit log",
};
type Control = keyof typeof CONTROLS;
type State = "open" | "reduced" | "closed";

type Threat = {
  place: "api" | "store" | "worker";
  kind: string;
  text: string;
  /** Returns the state and the reason, for the controls that are on. */
  judge: (on: Set<Control>) => [State, string];
};

const single =
  (control: Control, open: string, closed: string) =>
  (on: Set<Control>): [State, string] =>
    on.has(control) ? ["closed", closed] : ["open", open];

const needsLogin =
  (control: Control, open: string, closed: string) =>
  (on: Set<Control>): [State, string] => {
    if (!on.has(control)) return ["open", open];
    return on.has("login")
      ? ["closed", closed]
      : ["open", "Without a login, there is no user to check or record."];
  };

const THREATS: Threat[] = [
  {
    place: "api",
    kind: "Spoofing",
    text: "A stranger asks for an upload link.",
    judge: single("login", "Nobody checks who asks.", "Only users get links."),
  },
  {
    place: "store",
    kind: "Tampering",
    text: "A chosen file name overwrites a file.",
    judge: single(
      "names",
      "The user picks the storage name.",
      "The server picks the storage name.",
    ),
  },
  {
    place: "api",
    kind: "Information disclosure",
    text: "A changed ID fetches another team's file.",
    judge: needsLogin(
      "owner",
      "Any ID is answered.",
      "Each request is checked against the file's team.",
    ),
  },
  {
    place: "store",
    kind: "Denial of service",
    text: "Huge uploads fill storage.",
    judge: on =>
      on.has("limit")
        ? ["reduced", "Each file is capped. Many small files still add up."]
        : ["open", "A file can be any size."],
  },
  {
    place: "worker",
    kind: "Elevation of privilege",
    text: "A crafted file takes over the preview library.",
    judge: on => {
      const patch = on.has("patch");
      const sandbox = on.has("sandbox");
      if (patch && sandbox)
        return ["reduced", "Two layers. An unknown flaw can still pass both."];
      if (patch)
        return ["reduced", "Known flaws are fixed. A new one has full rights."];
      if (sandbox)
        return ["reduced", "A takeover is boxed in, but can still happen."];
      return ["open", "An old library runs with broad rights."];
    },
  },
  {
    place: "store",
    kind: "Elevation of privilege",
    text: "An uploaded page runs script as your site.",
    judge: single(
      "domain",
      "Files are served from your site's address.",
      "Files are served from another address.",
    ),
  },
  {
    place: "api",
    kind: "Repudiation",
    text: "A user deletes a file and denies it.",
    judge: needsLogin(
      "log",
      "Nothing records who did it.",
      "The log names the user and the time.",
    ),
  },
];

const PLACES = { api: "API", store: "File store", worker: "Preview worker" };

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.4rem 1rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; color: var(--text); }
  input { accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .browser { border: 1px solid var(--border-strong); padding: 0.35rem 0.6rem; text-align: center; color: var(--text); }
  .boundary { margin: 0.6rem 0; border-top: 2px dashed var(--border-strong); padding-top: 0.2rem; text-align: center; }
  .places { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; }
  .place { border: 1px solid var(--border-strong); padding: 0.4rem; text-align: center; color: var(--text); background: var(--surface-2); }
  .place b { display: block; min-height: 3em; font-weight: 600; }
  .chips { display: grid; gap: 0.25rem; min-height: 6rem; align-content: start; }
  .chip, .state { border: 2px solid var(--text); white-space: nowrap; }
  .chip { padding: 0 0.2rem; }
  [data-state="open"] { background: var(--text); color: var(--surface); }
  [data-state="reduced"] { border-style: dashed; color: var(--text); }
  [data-state="closed"] { border-color: var(--border); color: var(--muted); }
  .readout { margin: 0.9rem 0; min-height: 4.5em; color: var(--text); }
  ol { list-style: none; margin: 0; padding: 0; display: grid; }
  li { display: grid; grid-template-columns: 5.2rem minmax(0, 1fr); gap: 0.6rem; padding: 0.45rem 0; border-top: 1px solid var(--border); align-items: start; }
  .state { text-align: center; }
  .what { color: var(--text); }
  .why { display: block; color: var(--text-2); min-height: 3em; }
  @media (max-width: 34rem) { .why { min-height: 4.5em; } .chip { font-size: 0.6875rem; } }
  @media print { .controls { display: none; } }
`);

class UploadThreats extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    const boxes = Object.entries(PLACES).map(
      ([place, name]) =>
        `<div class="place"><b>${name}</b><div class="chips">${THREATS.map(
          (threat, i) =>
            threat.place === place
              ? `<span class="chip" data-chip="${i}"></span>`
              : "",
        ).join("")}</div></div>`,
    );
    const rows = THREATS.map(
      (threat, i) =>
        `<li><span class="state" data-row="${i}"></span><div><span class="what">T${i + 1} ${threat.kind}: ${threat.text}</span><span class="why" data-why="${i}"></span></div></li>`,
    );
    root.innerHTML = `
      <div class="controls" role="group" aria-label="Controls to turn on">${Object.entries(
        CONTROLS,
      )
        .map(
          ([key, name]) =>
            `<label><input type="checkbox" value="${key}"> ${name}</label>`,
        )
        .join("")}</div>
      <div class="browser">User's browser</div>
      <div class="boundary">- trust boundary -</div>
      <div class="places">${boxes.join("")}</div>
      <p class="readout" role="status"></p>
      <ol aria-label="Threats">${rows.join("")}</ol>`;

    const on = new Set<Control>();
    const find = (selector: string) =>
      root.querySelector<HTMLElement>(selector)!;
    const render = (change: string) => {
      const count = { open: 0, reduced: 0, closed: 0 };
      THREATS.forEach((threat, i) => {
        const [state, why] = threat.judge(on);
        count[state]++;
        const chip = find(`[data-chip="${i}"]`);
        chip.dataset.state = state;
        chip.textContent = `T${i + 1} ${state}`;
        const row = find(`[data-row="${i}"]`);
        row.dataset.state = state;
        row.textContent = state;
        find(`[data-why="${i}"]`).textContent = why;
      });
      find(".readout").textContent =
        `${change} Of ${THREATS.length} threats, ${count.open} are open, ${count.reduced} reduced and ${count.closed} closed.`;
    };

    root.addEventListener("change", event => {
      const input = event.target as HTMLInputElement;
      const control = input.value as Control;
      if (input.checked) on.add(control);
      else on.delete(control);
      render(`Turned ${input.checked ? "on" : "off"}: ${CONTROLS[control]}.`);
    });
    render("No controls are on.");
  }
}

customElements.define("gr-upload-threats", UploadThreats);
