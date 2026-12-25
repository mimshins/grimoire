/**
 * <gr-button-contract> — build a button out of a div or a native element and
 * see what it has: role, name, a place in the Tab order, and each way of
 * activating it. The test control is a real element that the reader can click,
 * Tab to, and press. The role and name rows apply the HTML and ARIA rules to the
 * chosen markup; they do not read the browser's accessibility tree.
 */
const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); margin: 0; }
  input:focus-visible, .test:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label.off { color: var(--muted); cursor: not-allowed; }
  .try { display: flex; gap: 0.75rem; align-items: center; min-height: 2.75rem; }
  .test { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; width: 6rem; height: 2.4rem; margin: 0; padding: 0; font: 500 0.8rem var(--font-mono); color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; user-select: none; }
  .test svg { width: 14px; height: 14px; stroke: currentcolor; stroke-width: 2; fill: none; }
  .count { font-variant-numeric: tabular-nums; }
  pre { margin: 0.75rem 0; min-height: 6em; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; color: var(--text); }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { text-align: left; vertical-align: top; padding: 0.3rem 0.5rem 0.3rem 0; border-top: 1px solid var(--border); font-weight: 400; }
  th { width: 38%; }
  td { height: 3em; color: var(--text); }
  .readout { margin: 0.9rem 0 0; min-height: 4.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const ICON = `<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12"/></svg>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>Element <select data-key="tag"><option>div</option><option>button</option></select></label>
    <label>Content <select data-key="content"><option value="icon">icon only</option><option value="text">text</option></select></label>
    <label><input type="checkbox" data-key="role"> role="button"</label>
    <label><input type="checkbox" data-key="tabindex"> tabindex="0"</label>
    <label><input type="checkbox" data-key="keys"> key handler</label>
    <label><input type="checkbox" data-key="label"> aria-label</label>
  </div>
  <div class="try"><span class="slot"></span><span class="count"></span></div>
  <pre aria-label="Markup of the test control"></pre>
  <table>
    <tbody>
      <tr><th scope="row">Role</th><td></td></tr>
      <tr><th scope="row">Name</th><td></td></tr>
      <tr><th scope="row">Reached by Tab</th><td></td></tr>
      <tr><th scope="row">Mouse click</th><td></td></tr>
      <tr><th scope="row">Enter key</th><td></td></tr>
      <tr><th scope="row">Space key</th><td></td></tr>
    </tbody>
  </table>
  <p class="readout" role="status"></p>`;

type State = {
  tag: "div" | "button";
  content: "icon" | "text";
  role: boolean;
  tabindex: boolean;
  keys: boolean;
  label: boolean;
};

/** Attributes a native button already covers. */
const BUILT_IN = ["role", "tabindex", "keys"] as const;

function facts(s: State): [string, boolean][] {
  const native = s.tag === "button";
  const button = native || s.role;
  const focus = native || s.tabindex;
  const keyed = native || (s.keys && focus);
  let name: [string, boolean];
  if (s.label && button) name = ['"Delete file", from aria-label', true];
  else if (s.label) name = ["not allowed: a plain div may not be named", false];
  else if (!button)
    name = [
      s.content === "text" ? 'none: "Delete" is read as loose text' : "none",
      false,
    ];
  else if (s.content === "text")
    name = ['"Delete", from the text inside', true];
  else name = ["none: the icon carries no text", false];
  const noKey = s.keys ? "no: focus cannot get here" : "no";
  const key: [string, boolean] = keyed
    ? [native ? "yes, built in" : "yes, your script", true]
    : [noKey, false];
  return [
    [
      button
        ? native
          ? "button, built in"
          : "button, from ARIA"
        : "none (generic)",
      button,
    ],
    name,
    [focus ? "yes" : "no", focus],
    ["yes", true],
    key,
    key,
  ];
}

class ButtonContract extends HTMLElement {
  declare state: State;
  declare root: ShadowRoot;
  declare runs: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    this.root = this.attachShadow({ mode: "open" });
    this.root.adoptedStyleSheets = [styles];
    this.root.innerHTML = TEMPLATE;
    this.state = {
      tag: "div",
      content: "icon",
      role: false,
      tabindex: false,
      keys: false,
      label: false,
    };
    this.runs = 0;
    this.render(
      "A div with a click handler. Click it, then try to reach it with Tab.",
    );
    this.root.addEventListener("change", event => {
      const control = event.target as HTMLInputElement | HTMLSelectElement;
      const key = control.dataset.key as keyof State;
      if (control.getAttribute("aria-disabled") === "true") {
        (control as HTMLInputElement).checked = false;
        return;
      }
      const value =
        control instanceof HTMLSelectElement ? control.value : control.checked;
      this.state = { ...this.state, [key]: value } as State;
      if (this.state.tag === "button")
        for (const name of BUILT_IN) this.state[name] = false;
      this.runs = 0;
      const rows = facts(this.state);
      const met = rows.filter(([, ok]) => ok).length;
      this.render(
        `Changed ${key === "tag" ? "the element" : key}. The control now has ${met} of ${rows.length} properties of a button.`,
      );
    });
  }

  markup() {
    const s = this.state;
    const attrs = [
      s.role ? ' role="button"' : "",
      s.tabindex ? ' tabindex="0"' : "",
      s.label ? ' aria-label="Delete file"' : "",
    ].join("");
    const body = s.content === "text" ? "Delete" : "<svg>×</svg>";
    return `<${s.tag}${attrs}>${body}</${s.tag}>\n+ click handler${s.keys ? "\n+ keydown and keyup handlers" : ""}`;
  }

  control() {
    const s = this.state;
    const element: HTMLElement = document.createElement(s.tag);
    element.className = "test";
    element.innerHTML = s.content === "text" ? "Delete" : ICON;
    if (element instanceof HTMLButtonElement) element.type = "button";
    if (s.role) element.setAttribute("role", "button");
    if (s.tabindex) element.tabIndex = 0;
    if (s.label) element.setAttribute("aria-label", "Delete file");
    let how = "a click";
    element.addEventListener("click", () => {
      this.runs++;
      this.count();
      this.root.querySelector(".readout")!.textContent =
        `The handler ran from ${how}.`;
      how = "a click";
    });
    element.addEventListener("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const key = event.key === " " ? "Space" : "Enter";
      if (s.tag === "button") how = `the ${key} key`;
      else if (!s.keys) {
        this.root.querySelector(".readout")!.textContent =
          `You pressed ${key} and nothing ran, because a div has no key behavior.`;
      } else {
        event.preventDefault();
        if (key === "Enter") {
          how = "the Enter key";
          element.click();
        }
      }
    });
    element.addEventListener("keyup", event => {
      if (s.tag === "div" && s.keys && event.key === " ") {
        how = "the Space key";
        element.click();
      }
    });
    return element;
  }

  count() {
    this.root.querySelector(".count")!.textContent =
      `handler ran: ${this.runs}`;
  }

  render(message: string) {
    const root = this.root;
    root.querySelector(".slot")!.replaceChildren(this.control());
    this.count();
    root.querySelector("pre")!.textContent = this.markup();
    const rows = facts(this.state);
    root.querySelectorAll("td").forEach((cell, i) => {
      cell.textContent = `${rows[i][1] ? "✓" : "✗"} ${rows[i][0]}`;
    });
    for (const input of root.querySelectorAll("input")) {
      const key = input.dataset.key as (typeof BUILT_IN)[number] | "label";
      const off = this.state.tag === "button" && key !== "label";
      input.checked = this.state[key];
      input.setAttribute("aria-disabled", String(off));
      input.parentElement!.classList.toggle("off", off);
    }
    root.querySelector(".readout")!.textContent = message;
  }
}

customElements.define("gr-button-contract", ButtonContract);
