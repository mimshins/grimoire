/**
 * <gr-request-gate> — one request from a page to `https://api.shop.example`.
 * The reader picks the page, the request, the cookie's SameSite value, the CORS
 * answer and a server-side write check, and sees whether the request is sent,
 * whether the session cookie goes with it, whether the server acts, and whether
 * the page's script can read the answer. A simplified model of Fetch and
 * RFC 6265bis: the cookie is `Secure`, and an unset one is over two minutes old.
 *
 * Attributes: `page`, `request`, `cookie`, `cors` (initial choices).
 * Authoring contract for interactive figures: docs/figures.md.
 */
const PAGES = {
  own: "API itself (api.shop.example)",
  site: "same site (www.shop.example)",
  cross: "hostile (evil.example)",
};
const REQUESTS = {
  link: "link click (GET)",
  form: "form POST",
  get: "fetch GET",
  text: "fetch POST, text/plain",
  json: "fetch POST, JSON",
  del: "fetch DELETE",
};
const COOKIES = {
  strict: "Strict",
  lax: "Lax",
  none: "None",
  chromium: "unset, Chrome or Edge",
  other: "unset, Safari or Firefox",
};
const CORS = {
  off: "no CORS headers",
  star: "allow *",
  list: "allow www + credentials",
  reflect: "reflect Origin + credentials",
};

type Choice = {
  page: keyof typeof PAGES;
  request: keyof typeof REQUESTS;
  cookie: keyof typeof COOKIES;
  cors: keyof typeof CORS;
  include: boolean;
  block: boolean;
  check: boolean;
};

type Verdict = { mark: "yes" | "no"; word: string; why: string };

function judge(c: Choice) {
  const own = c.page === "own";
  const navigates = c.request === "link" || c.request === "form";
  const write = c.request !== "link" && c.request !== "get";
  const preflight =
    !own && (c.request === "json" || c.request === "del") && !navigates;
  const trusted = c.page === "site" && c.cors === "list";
  const allows = c.cors === "reflect" || trusted;
  // `*` never satisfies a request that carries credentials.
  const shares = allows || (c.cors === "star" && !c.include);
  const sent = !preflight || shares;

  const asksFor = navigates || own || c.include;
  const crossSite = c.page === "cross";
  const lax = c.cookie === "lax" || c.cookie === "chromium";
  let cookie: Verdict;
  if (!sent) cookie = no("not sent", "the request never leaves");
  else if (!asksFor) cookie = no("left out", "fetch did not ask for it");
  else if (crossSite && c.cookie === "strict")
    cookie = no("held back", "Strict, and cross-site");
  else if (crossSite && lax && c.request !== "link")
    cookie = no("held back", "Lax allows only navigations that read");
  else if (crossSite && !navigates && c.block)
    cookie = no("held back", "third-party cookies are blocked");
  else
    cookie = yes(
      "attached",
      crossSite ? "cross-site allows it" : "same-site request",
    );

  const rejected = sent && c.check && write && !own && !trusted;
  let server: Verdict;
  if (!sent) server = no("nothing", "only the preflight arrived");
  else if (rejected) server = no("rejects", "403 from the write check");
  else if (cookie.mark === "no")
    server = no("anonymous", "no session, no user");
  else if (write) server = yes("changes", "acts as the logged-in user");
  else server = yes("answers", "with the user's data");

  let read: Verdict;
  if (navigates) read = no("no", "the browser shows the page to the user");
  else if (!sent) read = no("no", "there is no answer to read");
  else if (own) read = yes("yes", "same origin");
  else if (shares) read = yes("yes", "CORS shares the answer");
  else read = no("no", "no matching CORS permission");

  const request = !sent
    ? no("blocked", "preflight fails")
    : preflight
      ? yes("sent", "after a preflight")
      : yes("sent", "directly, no preflight");

  let summary: string;
  const acts = server.mark === "yes";
  if (own) summary = "Same origin: no cross-origin rule stands in the way.";
  else if (!sent)
    summary =
      "The preflight fails, so the browser never sends the real request.";
  else if (rejected)
    summary = "The request arrives, and your write check refuses it.";
  else if (acts && write && crossSite)
    summary = "CSRF: a hostile page changes data as the logged-in user.";
  else if (acts && write && !trusted)
    summary =
      "A sibling subdomain changes data as the user. SameSite does not stop it.";
  else if (acts && write) summary = "A trusted origin writes as the user.";
  else if (acts && read.mark === "yes" && crossSite)
    summary = "Data leak: a hostile page reads the user's answer.";
  else if (acts && read.mark === "yes")
    summary = "Cross-origin sharing works: the page reads the user's data.";
  else if (acts)
    summary = "The server answers as the user, but the script sees nothing.";
  else summary = "The request arrives without the user's session.";

  return { request, cookie, server, read, summary };
}

function yes(word: string, why: string): Verdict {
  return { mark: "yes", word, why };
}
function no(word: string, why: string): Verdict {
  return { mark: "no", word, why };
}

const ROWS = [
  ["request", "Request"],
  ["cookie", "Cookie"],
  ["server", "Server"],
  ["read", "Script reads"],
] as const;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.6rem 0.75rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.2rem; align-content: start; cursor: pointer; }
  select { width: 100%; min-width: 0; }
  .checks { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 0.4rem 1rem; }
  .checks label { display: inline-flex; gap: 0.4rem; align-items: center; }
  input { accent-color: var(--accent); }
  .checks label[aria-disabled="true"] { opacity: 0.45; }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  dl { margin: 0 0 0.9rem; display: grid; gap: 0.35rem; }
  .row { display: grid; grid-template-columns: 7.5rem 7rem minmax(0, 1fr); gap: 0.25rem 0.75rem; align-items: center; min-height: 3.2em; padding: 0.3rem 0.6rem; border: 1px solid var(--border-strong); }
  .row.no { border-style: dashed; }
  dt, dd { margin: 0; }
  .word { color: var(--text); font-weight: 600; }
  .readout { margin: 0; min-height: 4.5em; color: var(--text); }
  @media (max-width: 34rem) {
    .controls { grid-template-columns: minmax(0, 1fr); }
    .row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); min-height: 5.4em; align-content: center; }
    .why { grid-column: 1 / -1; }
  }
  @media print { .controls { display: none; } }
`);

const select = (name: string, label: string, options: object) =>
  `<label>${label}<select name="${name}">${Object.entries(options)
    .map(([value, text]) => `<option value="${value}">${text}</option>`)
    .join("")}</select></label>`;
const check = (name: string, label: string) =>
  `<label><input type="checkbox" name="${name}">${label}</label>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${select("page", "Page that sends", PAGES)}
    ${select("request", "Request", REQUESTS)}
    ${select("cookie", "Cookie SameSite", COOKIES)}
    ${select("cors", "Server's CORS answer", CORS)}
    <div class="checks">
      ${check("include", "fetch includes credentials")}
      ${check("block", "third-party cookies blocked")}
      ${check("check", "server checks writes")}
    </div>
  </div>
  <dl>${ROWS.map(
    ([key, title]) =>
      `<div class="row" data-row="${key}"><dt>${title}</dt><dd class="word"></dd><dd class="why"></dd></div>`,
  ).join("")}</dl>
  <p class="readout" role="status"></p>`;

class RequestGate extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;

    const pick = <K extends string>(
      name: string,
      options: Record<K, string>,
      fallback: K,
    ) => {
      const asked = this.getAttribute(name) ?? "";
      const element = root.querySelector<HTMLSelectElement>(
        `[name="${name}"]`,
      )!;
      element.value = Object.hasOwn(options, asked) ? asked : fallback;
      return element;
    };
    const page = pick("page", PAGES, "cross");
    const request = pick("request", REQUESTS, "form");
    const cookie = pick("cookie", COOKIES, "other");
    const cors = pick("cors", CORS, "off");
    const box = (name: string) =>
      root.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
    const include = box("include");
    const block = box("block");
    const guard = box("check");
    include.checked = true;

    const render = () => {
      const verdict = judge({
        page: page.value as Choice["page"],
        request: request.value as Choice["request"],
        cookie: cookie.value as Choice["cookie"],
        cors: cors.value as Choice["cors"],
        include: include.checked,
        block: block.checked,
        check: guard.checked,
      });
      for (const [key] of ROWS) {
        const row = root.querySelector(`[data-row="${key}"]`)!;
        const { mark, word, why } = verdict[key];
        row.classList.toggle("no", mark === "no");
        row.querySelector(".word")!.textContent = word;
        row.querySelector(".why")!.textContent = why;
      }
      root.querySelector(".readout")!.textContent = verdict.summary;

      const own = page.value === "own";
      const navigates = request.value === "link" || request.value === "form";
      for (const [input, inert] of [
        [include, own || navigates],
        [block, page.value !== "cross" || navigates],
        [guard, own || request.value === "link" || request.value === "get"],
      ] as const) {
        input.setAttribute("aria-disabled", String(inert));
        input.parentElement!.setAttribute("aria-disabled", String(inert));
      }
    };
    root.addEventListener("change", render);
    render();
  }
}

customElements.define("gr-request-gate", RequestGate);
