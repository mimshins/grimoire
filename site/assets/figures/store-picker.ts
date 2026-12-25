/**
 * <gr-store-picker> — choose what a piece of data needs and see which browser
 * stores still fit, with the requirement that ruled each other one out. The
 * rules are a simplification of the entry's sections; each row says "Fits" or
 * "Out" in text, and a filled or hollow square repeats it.
 *
 * Authoring contract for interactive figures: docs/figures.md. Every row and the
 * readout have a reserved height, so the figure never shifts.
 */
const NEEDS = [
  {
    key: "size",
    label: "size",
    options: { small: "1 KB", medium: "2 MB", large: "500 MB" },
  },
  {
    key: "life",
    label: "must last",
    options: {
      visit: "this page visit",
      restart: "a browser restart",
      weeks: "weeks without a visit",
    },
  },
  {
    key: "secret",
    label: "secrecy",
    options: {
      open: "page script may read it",
      hidden: "no script may read it",
    },
  },
  {
    key: "tabs",
    label: "tabs",
    options: { all: "all tabs share it", one: "one tab is enough" },
  },
  {
    key: "start",
    label: "needed",
    options: {
      later: "after the page starts",
      paint: "by script before first paint",
      server: "by the server on first request",
    },
  },
] as const;

type Choice = Record<(typeof NEEDS)[number]["key"], string>;

const STORES = [
  { id: "cookie", name: "Cookie set by script" },
  { id: "http", name: "HttpOnly cookie from server" },
  { id: "session", name: "sessionStorage" },
  { id: "local", name: "localStorage" },
  { id: "idb", name: "IndexedDB" },
  { id: "cache", name: "Cache API" },
  { id: "files", name: "Origin private files" },
] as const;

type Store = (typeof STORES)[number]["id"];

/** The first requirement that rules a store out, or "" when it fits. */
function reason(store: Store, need: Choice): string {
  const cookie = store === "cookie" || store === "http";
  const web = store === "session" || store === "local";
  if (need.secret === "hidden" && store !== "http") return "script can read it";
  if (cookie && need.size !== "small") return "a cookie holds 4096 bytes";
  if (web && need.size === "large") return "web storage holds 5 MiB";
  if (store === "session" && need.life !== "visit")
    return "gone when the tab closes";
  if (need.life === "weeks" && store !== "http")
    return "Safari may delete it after 7 days of use";
  if (store === "session" && need.tabs === "all")
    return "each tab has its own copy";
  if (need.start === "server" && !cookie) return "the server never receives it";
  if (need.start === "paint" && store === "http")
    return "no script can read it";
  if (need.start === "paint" && !cookie && !web)
    return "reads are asynchronous";
  return "";
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); gap: 0.6rem 0.75rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); gap: 0.5rem; align-items: center; }
  select { min-width: 0; width: 100%; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 4.5em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: 8px 15rem minmax(0, 1fr); column-gap: 0.6rem; align-content: start; min-height: 3em; padding: 0.35rem 0; border-top: 1px solid var(--border); }
  .mark { width: 8px; height: 8px; margin-top: 0.35rem; background: var(--accent); }
  .name { color: var(--text); font-weight: 600; }
  li.out .mark { background: none; box-shadow: inset 0 0 0 1px var(--border-strong); }
  li.out .name { color: var(--muted); font-weight: 400; }
  li.out .why { color: var(--muted); }
  @media (max-width: 40rem) {
    li { grid-template-columns: 8px minmax(0, 1fr); min-height: 4.5em; }
    .why { grid-column: 2; }
  }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="What the data needs">
    ${NEEDS.map(
      need =>
        `<label>${need.label}<select name="${need.key}">${Object.entries(
          need.options,
        )
          .map(([value, text]) => `<option value="${value}">${text}</option>`)
          .join("")}</select></label>`,
    ).join("")}
  </div>
  <p class="readout" role="status"></p>
  <ul aria-label="Browser stores">
    ${STORES.map(store => `<li><span class="mark" aria-hidden="true"></span><span class="name">${store.name}</span><span class="why"></span></li>`).join("")}
  </ul>`;

class StorePicker extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const selects = [...root.querySelectorAll("select")];
    const rows = [...root.querySelectorAll("li")];
    const readout = root.querySelector<HTMLElement>(".readout")!;
    // Start on a case where several stores fit.
    selects[1].value = "restart";

    const render = () => {
      const need = Object.fromEntries(
        selects.map(select => [select.name, select.value]),
      ) as Choice;
      const fits = STORES.filter((store, i) => {
        const why = reason(store.id, need);
        rows[i].classList.toggle("out", why !== "");
        rows[i].querySelector(".why")!.textContent = why
          ? `Out: ${why}.`
          : "Fits.";
        return why === "";
      });
      readout.textContent = fits.length
        ? `${fits.length} of ${STORES.length} stores fit: ${fits.map(store => store.name).join(", ")}.`
        : "No store fits. Change a requirement, or keep the data on the server.";
    };

    render();
    root.addEventListener("change", render);
  }
}

customElements.define("gr-store-picker", StorePicker);
