/**
 * <gr-supply-chain-stop> — a small dependency tree, one bad version, and six
 * defenses. Pick an attack and switch defenses on to see the first stage that
 * stops it. A teaching model with fixed rules, not a scanner.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
type Defense = "lock" | "wait" | "names" | "prov" | "scripts" | "sbom";
type Attack = {
  label: string;
  bad: "web-kit" | "parse-util" | "auth-core";
  version: string;
  /** Defenses that stop this attack. The lock file also needs a rebuild. */
  stops: Defense[];
  /** True when the bad version is already in the lock file. */
  locked?: boolean;
};

const ATTACKS: Record<string, Attack> = {
  token: {
    label: "Stolen publish token",
    bad: "parse-util",
    version: "2.1.1",
    stops: ["lock", "wait", "prov", "scripts"],
  },
  worm: {
    label: "Worm in the real release job",
    bad: "parse-util",
    version: "2.1.1",
    stops: ["lock", "wait", "scripts"],
  },
  patient: {
    label: "Patient maintainer",
    bad: "parse-util",
    version: "2.2.0",
    stops: ["lock"],
  },
  confusion: {
    label: "Public copy of a private name",
    bad: "auth-core",
    version: "99.0.0",
    stops: ["lock", "names"],
  },
  known: {
    label: "Known flaw, already installed",
    bad: "parse-util",
    version: "2.1.0",
    stops: [],
    locked: true,
  },
};

const DEFENSES: Record<Defense, string> = {
  lock: "lock file",
  wait: "3-day wait",
  names: "private names pinned",
  prov: "provenance required",
  scripts: "install scripts off",
  sbom: "SBOM and alerts",
};

const STAGES: { title: string; uses: Defense[] }[] = [
  { title: "1. Choose a version", uses: ["lock", "wait", "names"] },
  { title: "2. Check the evidence", uses: ["prov"] },
  { title: "3. Install", uses: ["scripts"] },
  { title: "4. Run in production", uses: ["sbom"] },
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  .pick { display: grid; gap: 0.2rem; flex: 1 1 14rem; max-width: 20rem; justify-items: stretch; }
  select { width: 100%; }
  input { accent-color: var(--accent); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 1rem; min-height: 6em; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 15rem) minmax(0, 1fr); gap: 1.25rem; align-items: start; }
  ul, ol { list-style: none; margin: 0; padding: 0; }
  .tree li { min-height: 3em; white-space: pre; }
  .tree .bad { color: var(--text); font-weight: 600; }
  .tree small { display: block; font-size: inherit; }
  .stages { display: grid; gap: 0.4rem; }
  .stages li { border: 1px solid var(--border); padding: 0.4rem 0.6rem; min-height: 4.5em; }
  .stages li.stop { border: 2px solid var(--accent); padding: calc(0.4rem - 1px) calc(0.6rem - 1px); color: var(--text); }
  .stages li.skip { border-style: dashed; color: var(--muted); }
  .stages b { display: block; font-weight: 600; }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 10.5em; } .stages li { min-height: 6em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label class="pick">Attack<select name="attack">${Object.entries(ATTACKS)
      .map(([key, a]) => `<option value="${key}">${a.label}</option>`)
      .join("")}</select></label>
    <label class="pick">Build<select name="build">
      <option value="update">Update to newest versions</option>
      <option value="rebuild">Ordinary rebuild</option>
    </select></label>
    ${Object.entries(DEFENSES)
      .map(
        ([key, text]) =>
          `<label><input type="checkbox" name="${key}"> ${text}</label>`,
      )
      .join("")}
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <ul class="tree" aria-label="Dependency tree"></ul>
    <ol class="stages" aria-label="Stages a version passes"></ol>
  </div>`;

class SupplyChainStop extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const asked = this.getAttribute("attack") ?? "";
    if (Object.hasOwn(ATTACKS, asked))
      root.querySelector("select")!.value = asked;
    root.addEventListener("change", () => this.render(root));
    this.render(root);
  }

  render(root: ShadowRoot) {
    const [attackSelect, buildSelect] = root.querySelectorAll("select");
    const on = (key: Defense) =>
      root.querySelector<HTMLInputElement>(`input[name="${key}"]`)!.checked;
    const attack = ATTACKS[attackSelect.value];
    const rebuild = buildSelect.value === "rebuild";
    // A lock file only holds the old version when the build does not update.
    const works = (key: Defense) =>
      on(key) && attack.stops.includes(key) && (key !== "lock" || rebuild);
    const stopAt = STAGES.findIndex(stage => stage.uses.some(works));
    const stopper = stopAt < 0 ? [] : STAGES[stopAt].uses.filter(works);

    // Blocking a script leaves the package installed: only its payload is stopped.
    const scriptOnly = stopper.includes("scripts");
    const node = (name: string, version: string, indent: string) => {
      const bad = name === attack.bad;
      const shown = bad ? attack.version : version;
      const state = !bad
        ? "clean"
        : stopAt < 0
          ? "BAD: reaches you"
          : scriptOnly
            ? "BAD: installed, not run"
            : "BAD: kept out";
      const pad = " ".repeat(indent.length);
      return `<li class="${bad ? "bad" : ""}">${indent}${name}@${shown}<small>${pad}${state}</small></li>`;
    };
    root.querySelector(".tree")!.innerHTML = [
      `<li>your-app<small>you wrote this</small></li>`,
      node("web-kit", "4.0.0", "└ "),
      node("parse-util", "2.1.0", "  └ "),
      node("auth-core", "1.3.0", "└ "),
      `<li>auth-core is your private package</li>`,
    ].join("");

    root.querySelector(".stages")!.innerHTML = STAGES.map((stage, i) => {
      const active = stage.uses.filter(on).map(key => DEFENSES[key]);
      let cls = "";
      let text = active.length
        ? `Passes: ${active.join(", ")}.`
        : "Passes: no defense on.";
      if (scriptOnly && i > stopAt) {
        text = "It ships, but its harmful script never ran.";
      } else if (stopAt >= 0 && i > stopAt) {
        cls = "skip";
        text = "Never reached.";
      } else if (i === stopAt) {
        cls = "stop";
        text = scriptOnly
          ? "STOPPED by install scripts off: installed, but never run."
          : `STOPPED by ${stopper.map(key => DEFENSES[key]).join(" and ")}.`;
      } else if (i === 3) {
        text = on("sbom")
          ? "It runs. An alert can name it once an advisory exists."
          : "It runs, and nothing tells you.";
      }
      return `<li class="${cls}"><b>${stage.title}</b>${text}</li>`;
    }).join("");

    let message: string;
    if (stopAt >= 0) {
      message = `Stopped at stage ${stopAt + 1} by ${stopper.map(key => DEFENSES[key]).join(" and ")}: ${attack.bad}@${attack.version} ${scriptOnly ? "is installed, but its script never runs." : "stays out."}`;
    } else if (attack.locked) {
      message = on("sbom")
        ? "The flawed version is already part of your build. No gate stops it, but an alert tells you that you are affected."
        : "The flawed version is already part of your build. It reaches production and nobody is told.";
    } else {
      message = `${attack.bad}@${attack.version} reaches production${on("sbom") ? ", and you can find it after someone reports it." : " and nobody is told."}`;
      if (on("lock") && !rebuild)
        message += " The update rewrote the lock file.";
    }
    root.querySelector(".readout")!.textContent = message;
  }
}

customElements.define("gr-supply-chain-stop", SupplyChainStop);
