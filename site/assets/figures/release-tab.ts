/**
 * <gr-release-tab> — one release, four visitors. The reader chooses the upload
 * order, whether old files stay, how long the HTML is cached, and whether file
 * names carry a hash, and sees which visitors break. A simulation: one main
 * script, one chunk loaded on demand, one server.
 * Authoring contract for interactive figures: docs/figures.md.
 */
type Build = 1 | 2;

type Setup = {
  assetsFirst: boolean;
  keepOld: boolean;
  htmlCached: boolean;
  hashed: boolean;
};

type Outcome = { broken: boolean; verdict: string; detail: string };

const VISITORS = [
  "Ana: her tab opened before the release. She clicks Settings after it.",
  "Ben: first visit, between the two upload steps.",
  "Cem: first visit, after the release.",
  "Dee: visited just before the release. She returns and opens Settings.",
];

const file = (setup: Setup, name: string, build: Build) =>
  setup.hashed ? `${name}.v${build}.js` : `${name}.js`;

const broken = (verdict: string, detail: string): Outcome => ({
  broken: true,
  verdict,
  detail,
});
const fine = (verdict: string, detail: string): Outcome => ({
  broken: false,
  verdict,
  detail,
});

/** A page of build 1 asks the server for its Settings chunk after the release. */
function oldPageOpensSettings(setup: Setup): Outcome {
  const name = file(setup, "settings", 1);
  if (!setup.hashed) {
    return broken(
      "Breaks: builds mixed",
      `Build 1 asks for ${name} and gets build 2 code.`,
    );
  }
  return setup.keepOld
    ? fine("Works, on build 1", `${name} is still on the server.`)
    : broken("Breaks: 404", `${name} was deleted by the release.`);
}

/** A first visit while only one of the two upload steps is done. */
function duringUpload(setup: Setup): Outcome {
  const html: Build = setup.assetsFirst ? 1 : 2;
  const uploaded: Build = setup.assetsFirst ? 2 : 1;
  const name = file(setup, "main", html);
  const got = `HTML of build ${html} asks for ${name}`;
  if (!setup.hashed) {
    return broken("Breaks: builds mixed", `${got} and gets build ${uploaded}.`);
  }
  const present = setup.assetsFirst ? setup.keepOld : false;
  if (present)
    return fine("Works, on build 1", `${got}, which is still there.`);
  const why = setup.assetsFirst ? "already deleted" : "not uploaded yet";
  return broken("Breaks: 404", `${got}, which is ${why}.`);
}

function outcomes(setup: Setup): Outcome[] {
  const newVisitor = fine(
    "Works",
    `HTML of build 2 loads ${file(setup, "main", 2)}.`,
  );
  let returning: Outcome;
  if (setup.htmlCached) {
    const settings = oldPageOpensSettings(setup);
    returning = {
      ...settings,
      detail: `Cached HTML of build 1. ${settings.detail}`,
    };
  } else if (setup.hashed) {
    returning = fine("Works", "Fresh HTML names the files of build 2.");
  } else {
    returning = broken(
      "Breaks: builds mixed",
      "HTML of build 2 runs main.js of build 1 from her cache.",
    );
  }
  return [
    oldPageOpensSettings(setup),
    duringUpload(setup),
    newVisitor,
    returning,
  ];
}

const CONTROLS: [keyof Setup, string, [string, string]][] = [
  ["assetsFirst", "Upload first", ["HTML", "scripts"]],
  ["keepOld", "Old files", ["deleted", "kept"]],
  ["htmlCached", "HTML cache", ["always check", "1 hour"]],
  ["hashed", "File names", ["fixed", "hashed"]],
];

const START: Setup = {
  assetsFirst: false,
  keepOld: false,
  htmlCached: true,
  hashed: true,
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.5rem 0.75rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.25rem; align-content: end; }
  select { width: 100%; }
  select[aria-disabled="true"] { opacity: 0.45; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 3em; color: var(--text); }
  ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
  li { border: 1px solid var(--border-strong); padding: 0.5rem 0.65rem; }
  li.broken { border-style: dashed; border-color: var(--critical); }
  li p { margin: 0; }
  .verdict { color: var(--text); font-weight: 600; margin-top: 0.3rem; }
  .detail { min-height: 4.5em; }
  @media (min-width: 40rem) { .detail { min-height: 3em; } }
  @media (max-width: 39.99rem) { .who { min-height: 3em; } }
  @media (max-width: 34rem) { .controls { grid-template-columns: repeat(2, minmax(0, 1fr)); } .readout { min-height: 6em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls">${CONTROLS.map(
    ([key, label, options]) =>
      `<label>${label}<select data-key="${key}">${options
        .map((text, i) => `<option value="${i}">${text}</option>`)
        .join("")}</select></label>`,
  ).join("")}</div>
  <p class="readout" role="status"></p>
  <ol>${VISITORS.map(
    who =>
      `<li><p class="who">${who}</p><p class="verdict"></p><p class="detail"></p></li>`,
  ).join("")}</ol>`;

class ReleaseTab extends HTMLElement {
  declare setup: Setup;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.setup = { ...START };
    for (const select of root.querySelectorAll("select")) {
      select.value = String(
        Number(this.setup[select.dataset.key as keyof Setup]),
      );
    }
    root.addEventListener("change", event => {
      const select = event.target as HTMLSelectElement;
      this.setup[select.dataset.key as keyof Setup] = select.value === "1";
      this.render();
    });
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const results = outcomes(this.setup);
    root.querySelectorAll("li").forEach((row, i) => {
      const { broken: fails, verdict, detail } = results[i];
      row.classList.toggle("broken", fails);
      row.querySelector(".verdict")!.textContent = verdict;
      row.querySelector(".detail")!.textContent = detail;
    });
    root
      .querySelector('[data-key="keepOld"]')!
      .setAttribute("aria-disabled", String(!this.setup.hashed));
    const count = results.filter(result => result.broken).length;
    const note = this.setup.hashed
      ? ""
      : " With fixed names, each upload overwrites the old file, so keeping old files changes nothing.";
    root.querySelector(".readout")!.textContent =
      `${count} of ${results.length} visitors break with these choices.${note}`;
  }
}

customElements.define("gr-release-tab", ReleaseTab);
