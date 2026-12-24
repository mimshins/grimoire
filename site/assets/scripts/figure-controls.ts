/**
 * Shared control styles for interactive figures. Each figure module styles its
 * own controls inside a shadow root, where the site's stylesheets cannot reach;
 * this sheet is appended to every figure's shadow root after the module's own,
 * so a dropdown looks and sizes the same in every figure: a typed box with a
 * drawn chevron instead of the operating system's menu button.
 */
const sheet = new CSSStyleSheet();
sheet.replaceSync(`
  select {
    appearance: none;
    -webkit-appearance: none;
    box-sizing: border-box;
    height: 2rem;
    min-width: 0;
    max-width: 100%;
    margin: 0;
    padding: 0 1.75rem 0 0.6rem;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    background: var(--surface-2);
    color: var(--text);
    font: 500 0.75rem/1 var(--font-mono);
    text-overflow: ellipsis;
    cursor: pointer;
  }
  select:hover { border-color: var(--accent); }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  select[aria-disabled="true"], select:disabled { color: var(--muted); cursor: not-allowed; }
  option { background: var(--surface); color: var(--text); }
  label:has(> select) { position: relative; }
  label:has(> select)::after {
    content: "";
    position: absolute;
    right: 0.7rem;
    bottom: 0.85rem;
    width: 0.3rem;
    height: 0.3rem;
    border-right: 1.5px solid var(--text-2);
    border-bottom: 1.5px solid var(--text-2);
    transform: rotate(45deg);
    pointer-events: none;
  }
  @media print { label:has(> select)::after { display: none; } }
`);

const dress = (element: Element) => {
  const root = element.shadowRoot;
  if (root && !root.adoptedStyleSheets.includes(sheet)) {
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
  }
};

function dressAll(root: ParentNode) {
  for (const host of root.querySelectorAll(".interactive > *")) {
    const name = host.localName;
    if (name.startsWith("gr-")) {
      customElements.whenDefined(name).then(() => dress(host));
    }
  }
}

dressAll(document);
document.addEventListener("grimoire:figure", event =>
  dressAll((event as CustomEvent<HTMLElement>).detail),
);
